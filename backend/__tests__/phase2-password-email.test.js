import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import SellerProfile from '../models/SellerProfile.js';
import Order from '../models/Order.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 2.1 — Forgot/Reset Password, Email Verification & Transactional Emails', () => {
  let customerEmail = 'p2reset@example.com';
  let customerToken = '';
  let productId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Order.deleteMany({}),
    ]);

    const user = new User({
      fullName: 'Phase2 User',
      email: customerEmail,
      phoneNumber: '+919876543270',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await user.setPassword('OldPass@123');
    await user.save();
    customerToken = generateTokens(user).accessToken;

    const sellerUser = new User({
      fullName: 'Phase2 Seller',
      email: 'p2seller@example.com',
      phoneNumber: '+919888800070',
      role: 'SELLER',
    });
    await sellerUser.setPassword('Seller@123');
    await sellerUser.save();

    const seller = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Phase2 Mail Store',
      businessEmail: 'p2seller@example.com',
      businessPhone: '+919888800070',
      storeSlug: 'p2-mail-store',
      isApproved: true,
    });

    const cat = await Category.create({
      name: 'P2 Books',
      slug: 'p2-books',
    });

    const prod = await Product.create({
      title: 'Transactional Email Test Book',
      slug: 'transactional-email-test-book',
      brand: 'PressTest',
      category: 'P2 Books',
      categoryRef: cat._id,
      sellerId: seller._id,
      price: 599,
      mrp: 799,
      stock: 10,
      imageLight: '/favicon.svg',
      description: 'Test item for transactional email dispatch',
    });
    productId = prod._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('returns identical generic 200 responses for known and unknown emails on POST /auth/forgot-password', async () => {
    const knownRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: customerEmail });

    const unknownRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'doesnotexist@example.com' });

    expect(knownRes.statusCode).toEqual(200);
    expect(unknownRes.statusCode).toEqual(200);
    expect(knownRes.body.message).toBe(unknownRes.body.message);
  });

  it('issues hashed single-use reset token, resets password, and rejects token reuse', async () => {
    const { clearSentMessagesForTest, getSentMessagesForTest } = await import(
      '../services/notificationService.js'
    );
    clearSentMessagesForTest();

    await request(app).post('/api/v1/auth/forgot-password').send({ email: customerEmail });

    const sent = getSentMessagesForTest().filter((m) => m.to === customerEmail && m.type === 'PASSWORD_RESET');
    expect(sent.length).toBe(1);
    const rawToken = sent[0].meta.rawToken;
    expect(rawToken).toBeDefined();

    // User document stores hash, not raw token
    const dbUser = await User.findOne({ email: customerEmail });
    expect(dbUser.resetPasswordTokenHash).toBeDefined();
    expect(dbUser.resetPasswordTokenHash).not.toBe(rawToken);

    // Reject weak password < 8 chars
    const weakRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawToken, password: 'short' });
    expect(weakRes.statusCode).toEqual(400);

    // Valid reset succeeds
    const resetRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawToken, password: 'NewStrong@123' });
    expect(resetRes.statusCode).toEqual(200);

    // Reusing the same token must fail
    const reuseRes = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: rawToken, password: 'Another@123' });
    expect(reuseRes.statusCode).toEqual(400);

    // New password works for login
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: customerEmail, password: 'NewStrong@123' });
    expect(loginRes.statusCode).toEqual(200);
  });

  it('sends verification email on register (isEmailVerified starts false) and verifies via token', async () => {
    const { clearSentMessagesForTest, getSentMessagesForTest } = await import(
      '../services/notificationService.js'
    );
    clearSentMessagesForTest();

    const regRes = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Verify Me',
      email: 'verifyme@example.com',
      password: 'StrongPass@123',
      phoneNumber: '+919876543279',
    });

    expect(regRes.statusCode).toEqual(201);
    const createdUser = await User.findOne({ email: 'verifyme@example.com' });
    expect(createdUser.isEmailVerified).toBe(false);

    const verifyEmails = getSentMessagesForTest().filter(
      (m) => m.to === 'verifyme@example.com' && m.type === 'EMAIL_VERIFICATION'
    );
    expect(verifyEmails.length).toBe(1);

    const verifyRes = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: verifyEmails[0].meta.rawToken });
    expect(verifyRes.statusCode).toEqual(200);

    const verifiedUser = await User.findOne({ email: 'verifyme@example.com' });
    expect(verifiedUser.isEmailVerified).toBe(true);
  });

  it('dispatches non-blocking order confirmation and cancellation transactional emails', async () => {
    const { clearSentMessagesForTest, getSentMessagesForTest } = await import(
      '../services/notificationService.js'
    );
    clearSentMessagesForTest();

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId, quantity: 1 }],
        paymentMethod: 'COD',
      });
    expect(orderRes.statusCode).toEqual(201);

    const confEmails = getSentMessagesForTest().filter(
      (m) => m.to === customerEmail && m.type === 'ORDER_CONFIRMATION'
    );
    expect(confEmails.length).toBe(1);

    const cancelRes = await request(app)
      .post(`/api/v1/orders/${orderRes.body.data._id}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(cancelRes.statusCode).toEqual(200);

    const cancelEmails = getSentMessagesForTest().filter(
      (m) => m.to === customerEmail && m.type === 'ORDER_CANCELLED'
    );
    expect(cancelEmails.length).toBe(1);
  });
});
