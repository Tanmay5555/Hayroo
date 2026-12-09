import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';

jest.setTimeout(35000);

describe('Phase 4.3 — Cross-Origin CSRF Double-Submit & Memory-Buffered Media Upload', () => {
  let customerToken = '';

  beforeAll(async () => {
    await connectDB();
    await User.deleteMany({ email: 'csrfuser@example.com' });

    const user = new User({
      fullName: 'CSRF Tester',
      email: 'csrfuser@example.com',
      phoneNumber: '+919876543295',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await user.setPassword('password123');
    await user.save();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('issues csrfToken cookie + X-CSRF-Token header and rejects cookie-authenticated mutations without matching header', async () => {
    const agent = request.agent(app);

    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'csrfuser@example.com', password: 'password123' });
    expect(loginRes.status).toBe(200);
    customerToken = loginRes.body.data.accessToken;

    const csrfTokenHeader = loginRes.headers['x-csrf-token'];
    expect(csrfTokenHeader).toBeDefined();
    expect(csrfTokenHeader.length).toBeGreaterThanOrEqual(24);

    // Cookie-authenticated POST without X-CSRF-Token must be blocked (403)
    const missingCsrfRes = await agent
      .post('/api/v1/users/addresses')
      .send({
        addressLine1: '22 Residency Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560025',
      });
    expect(missingCsrfRes.status).toBe(403);

    // Cookie-authenticated POST with mismatched X-CSRF-Token must be blocked (403)
    const badCsrfRes = await agent
      .post('/api/v1/users/addresses')
      .set('X-CSRF-Token', 'forged-token-value')
      .send({
        addressLine1: '22 Residency Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560025',
      });
    expect(badCsrfRes.status).toBe(403);

    // Cookie-authenticated POST with valid matching X-CSRF-Token succeeds (201)
    const validCsrfRes = await agent
      .post('/api/v1/users/addresses')
      .set('X-CSRF-Token', csrfTokenHeader)
      .send({
        addressLine1: '22 Residency Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560025',
      });
    expect(validCsrfRes.status).toBe(201);

    // GET /auth/csrf-token issues a usable token cleanly
    const tokenRes = await agent.get('/api/v1/auth/csrf-token');
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.body.data.csrfToken).toBeDefined();
  });

  it('rejects non-image upload and stores valid PNG image cleanly via media storage service', async () => {
    const invalidRes = await request(app)
      .post('/api/v1/upload')
      .set('Authorization', `Bearer ${customerToken}`)
      .attach('image', Buffer.from('not-an-image'), {
        filename: 'exploit.svg',
        contentType: 'image/svg+xml',
      });
    expect(invalidRes.status).toBe(400);

    // Minimal 1x1 valid PNG header bytes
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const validUploadRes = await request(app)
      .post('/api/v1/upload')
      .set('Authorization', `Bearer ${customerToken}`)
      .attach('image', pngBytes, {
        filename: 'avatar.png',
        contentType: 'image/png',
      });
    expect(validUploadRes.status).toBe(200);
    expect(validUploadRes.body.data.url).toMatch(/\/uploads\/img-.*\.png$/);
    expect(validUploadRes.body.data.storageProvider).toBeDefined();
  });
});
