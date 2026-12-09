import request from 'supertest';
import mongoose from 'mongoose';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import { errorHandler } from '../middleware/errorMiddleware.js';

jest.setTimeout(25000);

describe('Phase 4.2 — Security Headers, Production Error Masking & Vercel Headers', () => {
  beforeAll(async () => {
    await connectDB();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('emits Helmet security headers including CSP Report-Only policy', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy-report-only']).toBeDefined();
  });

  it('masks internal error message and stack trace on 500 errors in production', async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const miniApp = express();
      miniApp.get('/boom', () => {
        throw new Error('Mongoose connection string mongodb+srv://user:secret@cluster failed');
      });
      miniApp.use(errorHandler);

      const res = await request(miniApp).get('/boom');
      expect(res.status).toBe(500);
      expect(res.body.message).toBe('Internal Server Error');
      expect(JSON.stringify(res.body)).not.toContain('mongodb+srv');
      expect(res.body.errors).toBeFalsy();
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('configures HSTS, X-Frame-Options, Referrer-Policy, Permissions-Policy, and CSP in root vercel.json', () => {
    const vercelPath = path.resolve(process.cwd(), '..', 'vercel.json');
    const altPath = path.resolve(process.cwd(), 'vercel.json');
    const resolved = fs.existsSync(vercelPath) ? vercelPath : altPath;
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));

    expect(Array.isArray(raw.headers)).toBe(true);
    const globalRule = raw.headers.find((h) => h.source === '/(.*)');
    expect(globalRule).toBeDefined();
    const headerKeys = new Set(globalRule.headers.map((h) => h.key.toLowerCase()));
    expect(headerKeys.has('strict-transport-security')).toBe(true);
    expect(headerKeys.has('x-frame-options')).toBe(true);
    expect(headerKeys.has('x-content-type-options')).toBe(true);
    expect(headerKeys.has('referrer-policy')).toBe(true);
    expect(headerKeys.has('permissions-policy')).toBe(true);
    expect(headerKeys.has('content-security-policy')).toBe(true);
  });
});
