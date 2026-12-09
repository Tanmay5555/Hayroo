import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 1.5 — Access Control: Suspended Accounts & Unapproved Sellers (BUG-09/10)', () => {
  let activeCustomerId = '';
  let activeCustomerToken = '';
  let activeCustomerRefresh = '';
  let adminToken = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
    ]);

    const buyer = new User({
      fullName: 'Active Buyer',
      email: 'activebuyer@example.com',
      phoneNumber: '+919876543260',
      role: 'CUSTOMER',
      isPhoneVerified: true,
      isActive: true,
    });
    await buyer.setPassword('password123');
    await buyer.save();
    activeCustomerId = buyer._id.toString();
    const tokens = generateTokens(buyer);
    activeCustomerToken = tokens.accessToken;
    activeCustomerRefresh = tokens.refreshToken;

    const admin = new User({
      fullName: 'Access Admin',
      email: 'accessadmin@example.com',
      phoneNumber: '+919999900060',
      role: 'ADMIN',
      isPhoneVerified: true,
      isActive: true,
    });
    await admin.setPassword('admin123');
    await admin.save();
    adminToken = generateTokens(admin).accessToken;

    await Category.create({
      name: 'Access Electronics',
      slug: 'access-electronics',
      commissionPercent: 10,
    });
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('rejects suspended (isActive: false) user on authenticate, login, and refresh', async () => {
    await User.findByIdAndUpdate(activeCustomerId, { isActive: false });

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${activeCustomerToken}`);
    expect(meRes.statusCode).toEqual(403);

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'activebuyer@example.com', password: 'password123' });
    expect(loginRes.statusCode).toEqual(403);

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: activeCustomerRefresh });
    expect(refreshRes.statusCode).toEqual(403);
  });

  it('defaults newly onboarded SELLER to isApproved: false and blocks product creation until approved', async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Unverified Merchant',
        email: 'unverifiedseller@example.com',
        password: 'StrongPassword@123',
        phoneNumber: '+919888800061',
        role: 'SELLER',
      });

    expect(regRes.statusCode).toEqual(201);
    expect(regRes.body.data.user.role).toBe('CUSTOMER');

    const applyRes = await request(app)
      .post('/api/v1/seller/apply')
      .set('Authorization', `Bearer ${regRes.body.data.accessToken}`)
      .send({ businessName: 'Unverified Merchant Store' });

    expect(applyRes.statusCode).toEqual(201);
    const sellerToken = applyRes.body.data.accessToken;
    const sellerProfileId = applyRes.body.data.user.sellerProfileId;

    const profile = await SellerProfile.findById(sellerProfileId);
    expect(profile).toBeTruthy();
    expect(profile.isApproved).toBe(false);

    // Block /seller/products when unapproved
    const blockedSellerCreate = await request(app)
      .post('/api/v1/seller/products')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        title: 'Unapproved Phone',
        description: 'Should be blocked until KYC approval',
        price: 9999,
        category: 'Access Electronics',
      });
    expect(blockedSellerCreate.statusCode).toEqual(403);

    // Block /products when unapproved
    const blockedPublicCreate = await request(app)
      .post('/api/v1/products')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        title: 'Unapproved Phone 2',
        description: 'Should also be blocked',
        price: 9999,
        category: 'Access Electronics',
      });
    expect(blockedPublicCreate.statusCode).toEqual(403);

    // Admin approves merchant -> product creation succeeds
    const toggleRes = await request(app)
      .patch(`/api/v1/admin/sellers/${sellerProfileId}/toggle-status`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(toggleRes.statusCode).toEqual(200);

    const okCreate = await request(app)
      .post('/api/v1/seller/products')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        title: 'Approved Phone',
        description: 'Now allowed after approval',
        price: 9999,
        category: 'Access Electronics',
      });
    expect(okCreate.statusCode).toEqual(201);
  });
});
