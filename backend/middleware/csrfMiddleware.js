import crypto from 'crypto';
import { sendError } from '../utils/apiResponse.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const CSRF_EXEMPT_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/phone/otp-request',
  '/api/v1/auth/phone/otp-verify',
  '/api/v1/auth/forgot-password',
  '/api/v1/auth/reset-password',
  '/api/v1/auth/firebase-login',
  '/api/v1/auth/verify-email',
  '/api/v1/payments/razorpay/webhook',
]);

const timingSafeEqualString = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
};

/**
 * Enforces double-submit CSRF validation (X-CSRF-Token header === csrfToken cookie)
 * on state-changing requests authenticated via cookies (rather than explicit Bearer header).
 */
export const verifyCsrfForCookieSessions = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const reqPath = (req.originalUrl || req.url || '').split('?')[0];
  if (CSRF_EXEMPT_PATHS.has(reqPath)) {
    return next();
  }

  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  const hasAuthCookie = Boolean(req.cookies?.accessToken || req.cookies?.refreshToken);

  if (!hasAuthCookie || hasBearer) {
    return next();
  }

  const cookieToken = req.cookies?.csrfToken;
  const headerToken = req.headers['x-csrf-token'];

  if (!timingSafeEqualString(cookieToken, headerToken)) {
    return sendError(res, 403, 'Invalid or missing CSRF token');
  }

  return next();
};
