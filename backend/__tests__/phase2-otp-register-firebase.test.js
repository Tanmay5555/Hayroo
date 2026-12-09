import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import { firebaseAuth } from '../config/firebase.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 2.2 — SMS OTP Security, Password Policy, Seller Apply & Firebase Seller Sign-In (BUG-04/14)', () => {
  beforeAll(async () => {
    await connectDB();
    await Promise.all([User.deleteMany({}), SellerProfile.deleteMany({})]);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await mongoose.connection.close();
  });

  it('rejects weak < 8 char passwords and forces CUSTOMER role on public POST /auth/register', async () => {
    const weakRes = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Weak Pass',
      email: 'weakp2@example.com',
      password: '1234567',
      phoneNumber: '+919876543281',
    });
    expect(weakRes.statusCode).toEqual(400);

    const sellerAttemptRes = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Public Seller Attempt',
      email: 'pubseller@example.com',
      password: 'StrongPass@123',
      phoneNumber: '+919876543282',
      role: 'SELLER',
    });
    expect(sellerAttemptRes.statusCode).toEqual(201);
    expect(sellerAttemptRes.body.data.user.role).toBe('CUSTOMER');
    expect(sellerAttemptRes.body.data.user.sellerProfileId).toBeFalsy();
  });

  it('allows authenticated CUSTOMER to upgrade via POST /seller/apply with isApproved: false', async () => {
    const cust = new User({
      fullName: 'Aspiring Merchant',
      email: 'aspiring@example.com',
      phoneNumber: '+919876543283',
      role: 'CUSTOMER',
    });
    await cust.setPassword('StrongPass@123');
    await cust.save();
    const token = generateTokens(cust).accessToken;

    const applyRes = await request(app)
      .post('/api/v1/seller/apply')
      .set('Authorization', `Bearer ${token}`)
      .send({ businessName: 'Aspiring Craft Co' });

    expect(applyRes.statusCode).toEqual(201);
    expect(applyRes.body.data.sellerProfile.isApproved).toBe(false);
    expect(applyRes.body.data.user.role).toBe('SELLER');
  });

  it('enforces real OTP match (no 582914/123456 bypass), checks expiry, and locks after 5 failed attempts', async () => {
    const { clearSentMessagesForTest, getSentMessagesForTest } = await import(
      '../services/notificationService.js'
    );
    clearSentMessagesForTest();

    const phone = '+919876543284';
    const reqRes = await request(app).post('/api/v1/auth/phone/otp-request').send({ phoneNumber: phone });
    expect(reqRes.statusCode).toEqual(200);
    // Must never leak testOtpHint in response
    expect(reqRes.body.data.testOtpHint).toBeUndefined();

    const smsList = getSentMessagesForTest().filter((m) => m.to === phone && m.type === 'PHONE_OTP');
    expect(smsList.length).toBe(1);
    const actualOtp = smsList[0].meta.otp;

    // Hardcoded 123456/582914 bypass must fail
    const bypassOtp = actualOtp === '123456' ? '582914' : '123456';
    const bypassRes = await request(app)
      .post('/api/v1/auth/phone/otp-verify')
      .send({ phoneNumber: phone, otp: bypassOtp });
    expect(bypassRes.statusCode).toEqual(400);

    // Exhaust remaining attempts -> lock out
    for (let i = 0; i < 4; i++) {
      await request(app)
        .post('/api/v1/auth/phone/otp-verify')
        .send({ phoneNumber: phone, otp: '000000' });
    }
    const lockedRes = await request(app)
      .post('/api/v1/auth/phone/otp-verify')
      .send({ phoneNumber: phone, otp: actualOtp });
    expect(lockedRes.statusCode).toEqual(429);

    // Clear lock and expire OTP -> reject expired even if otp matches
    await User.findOneAndUpdate(
      { phoneNumber: phone },
      { otpAttempts: 0, otpLockedUntil: null, otpExpiresAt: new Date(Date.now() - 1000) }
    );
    const expiredRes = await request(app)
      .post('/api/v1/auth/phone/otp-verify')
      .send({ phoneNumber: phone, otp: actualOtp });
    expect(expiredRes.statusCode).toEqual(400);
  });

  it('provisions SellerProfile cleanly on Google/Firebase sign-in as SELLER without userPhone ReferenceError', async () => {
    const verifySpy = jest.spyOn(firebaseAuth, 'verifyIdToken').mockResolvedValueOnce({
      uid: 'fb-seller-p2-001',
      email: 'g-seller-p2@example.com',
      name: 'Google Merchant',
    });

    const res = await request(app).post('/api/v1/auth/firebase-login').send({
      idToken: 'valid-mocked-fb-token',
      targetRole: 'SELLER',
    });

    verifySpy.mockRestore();

    expect(res.statusCode).toEqual(200);
    expect(res.body.data.user.role).toBe('SELLER');
    expect(res.body.data.user.sellerProfileId).toBeDefined();

    const prof = await SellerProfile.findById(res.body.data.user.sellerProfileId);
    expect(prof.isApproved).toBe(false);
    expect(prof.businessPhone).toBeTruthy();
  });
});
