import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import path from 'path';
import fs from 'fs';

import apiRoutes from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorMiddleware.js';
import { verifyCsrfForCookieSessions } from './middleware/csrfMiddleware.js';
import { getDynamicSitemapXml } from './controllers/seoController.js';
import { getOrderVelocityMetrics } from './services/monitoringService.js';
import { setupSwagger } from './config/swagger.js';

const app = express();
const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

// Trust reverse proxy (Nginx, Render, Cloudflare) for accurate IP rate limiting
app.set('trust proxy', 1);

// Security HTTP Headers (Helmet CSP starts in report-only mode)
app.use(
  helmet({
    contentSecurityPolicy: {
      reportOnly: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://checkout.razorpay.com',
          'https://apis.google.com',
          'https://www.googletagmanager.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: [
          "'self'",
          'https://api.razorpay.com',
          'https://lumberjack.razorpay.com',
          'https://*.googleapis.com',
          'https://*.firebaseio.com',
          'https://*.supabase.co',
        ],
        frameSrc: [
          "'self'",
          'https://api.razorpay.com',
          'https://checkout.razorpay.com',
          'https://*.firebaseapp.com',
          'https://accounts.google.com',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// Build allowed CORS origins list from environment & defaults
const defaultOrigins = [
  'https://apexbazaar.com',
  'https://www.apexbazaar.com',
  'https://hayroo.store',
  'https://www.hayroo.store',
  'https://hayroo-mocha.vercel.app',
  ...(!isProd
    ? [
        'http://localhost:5173',
        'http://localhost:5174',
        'http://localhost:3000',
        'http://127.0.0.1:5173',
      ]
    : []),
];

const parseOrigins = (raw) =>
  (raw || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

const envOrigins = [
  ...parseOrigins(process.env.ALLOWED_ORIGINS),
  ...parseOrigins(process.env.CORS_ORIGINS),
];

const allowedOrigins = Array.from(
  new Set([
    ...defaultOrigins,
    ...envOrigins,
    ...(process.env.CLIENT_URL ? [process.env.CLIENT_URL.trim().replace(/\/+$/, '')] : []),
  ])
);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no Origin header (curl, server-to-server, mobile apps)
      if (!origin) {
        return callback(null, true);
      }
      const normalizedOrigin = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }
      if (!isProd && (normalizedOrigin.startsWith('http://localhost:') || normalizedOrigin.startsWith('http://127.0.0.1:'))) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS'));
    },
    credentials: true,
    exposedHeaders: ['X-CSRF-Token', 'x-correlation-id'],
  })
);

// Correlation ID Middleware
app.use((req, res, next) => {
  const correlationId =
    req.headers['x-correlation-id'] || `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  req.correlationId = correlationId;
  res.setHeader('x-correlation-id', correlationId);
  next();
});

// Request logging
if (!isTest) {
  app.use(
    morgan(isProd ? 'combined' : 'dev')
  );
}

// Body parsing with bounded limits & rawBody capture for webhook HMAC verification
app.use(
  express.json({
    limit: '1mb',
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// Custom recursive input sanitizer to strip MongoDB operators ($ / .)
const sanitizeObject = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    obj.forEach(sanitizeObject);
    return obj;
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else if (typeof obj[key] === 'object') {
      sanitizeObject(obj[key]);
    }
  }
  return obj;
};

app.use((req, res, next) => {
  if (req.body) sanitizeObject(req.body);
  if (req.params) sanitizeObject(req.params);
  if (req.query) sanitizeObject(req.query);
  next();
});

app.use(verifyCsrfForCookieSessions);

// Rate Limiting (disabled in automated test suite)
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { success: false, message: 'Too many requests, please try again shortly.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { success: false, message: 'Too many authentication attempts. Please try again in 15 minutes.' },
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { success: false, message: 'Too many OTP requests. Please wait 15 minutes.' },
});

const couponLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { success: false, message: 'Too many coupon attempts. Please wait a few minutes.' },
});

const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { success: false, message: 'Too many checkout attempts. Please wait a few minutes.' },
});

app.use('/api/v1/auth/login', authLimiter);
app.use('/api/v1/auth/register', authLimiter);
app.use('/api/v1/auth/forgot-password', otpLimiter);
app.use('/api/v1/auth/reset-password', authLimiter);
app.use('/api/v1/auth/phone/otp-request', otpLimiter);
app.use('/api/v1/auth/phone/otp-verify', otpLimiter);
app.use('/api/v1/coupons/apply', couponLimiter);
app.use('/api/v1/orders/confirm', checkoutLimiter);
app.use('/api/v1/orders/create-payment-intent', checkoutLimiter);
app.use('/api/v1/orders', checkoutLimiter);
app.use('/api/v1', apiLimiter);

// Serve uploaded media statically (with nosniff security header)
const uploadDirs = [
  path.join(process.cwd(), 'uploads'),
  path.join(process.cwd(), 'backend', 'uploads'),
  path.join(process.cwd(), 'public', 'uploads'),
];
for (const dir of uploadDirs) {
  if (fs.existsSync(dir)) {
    app.use(
      '/uploads',
      express.static(dir, {
        setHeaders: (res) => {
          res.setHeader('X-Content-Type-Options', 'nosniff');
        },
      })
    );
  }
}

// Swagger API Documentation (disable or restrict if explicitly configured)
if (process.env.ENABLE_SWAGGER !== 'false') {
  setupSwagger(app);
}

// API v1 Routes
app.use('/api/v1', apiRoutes);
app.get('/sitemap.xml', getDynamicSitemapXml);

// Health check endpoint
app.get('/health', (req, res) => {
  const dbStateMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };
  res.json({
    status: 'ok',
    store: 'ApexBazaar Multi-Vendor Marketplace',
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    database: dbStateMap[mongoose.connection.readyState] || 'unknown',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date(),
    rolesSupported: ['CUSTOMER', 'SELLER', 'ADMIN', 'SUPPORT_STAFF', 'DELIVERY_PARTNER'],
  });
});

// Operational telemetry & zero-order velocity check for Uptime / Alerting monitors
app.get('/health/metrics', async (req, res, next) => {
  try {
    const dbConnected = mongoose.connection.readyState === 1;
    const velocity = dbConnected
      ? await getOrderVelocityMetrics()
      : {
          ordersLastHour: 0,
          ordersLast24Hours: 0,
          totalOrders: 0,
          lastOrderAt: null,
          zeroOrderAlert: false,
          alertReason: null,
        };
    const mem = process.memoryUsage();
    return res.status(dbConnected ? 200 : 503).json({
      status: dbConnected ? 'ok' : 'degraded',
      database: dbConnected ? 'connected' : 'disconnected',
      uptimeSeconds: Math.round(process.uptime()),
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      sentryConfigured: Boolean(process.env.SENTRY_DSN),
      ...velocity,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return next(err);
  }
});

// 404 & Global Error Handlers
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
