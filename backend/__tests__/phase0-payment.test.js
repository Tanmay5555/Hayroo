import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import Order from '../models/Order.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 0 Security — Block Unverified Online Payments (BUG-01)', () => {
  let customerToken = '';
  let testProductId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Order.deleteMany({}),
    ]);

    const customer = new User({
      fullName: 'Phase0 Test Buyer',
      email: 'phase0buyer@example.com',
      phoneNumber: '+919876543211',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const sellerUser = new User({
      fullName: 'Phase0 Seller',
      email: 'phase0seller@example.com',
      phoneNumber: '+919888800011',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Phase0 Store',
      businessEmail: 'phase0seller@example.com',
      businessPhone: '+919888800011',
      storeSlug: 'phase0-store',
      isApproved: true,
    });

    const category = await Category.create({
      name: 'Phase0 Audio',
      slug: 'phase0-audio',
      commissionPercent: 10,
    });

    const product = await Product.create({
      title: 'Phase0 Test Headphones',
      slug: 'phase0-test-headphones',
      brand: 'TestBrand',
      category: 'Phase0 Audio',
      categoryRef: category._id,
      sellerId: sellerProfile._id,
      price: 1999,
      mrp: 2499,
      stock: 10,
      imageLight: '/favicon.svg',
      description: 'Test product for payment containment',
    });
    testProductId = product._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('never marks a newly created Razorpay order as Paid without verification', async () => {
    const res = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 1 }],
        paymentMethod: 'Razorpay',
      });

    expect(res.statusCode).toEqual(201);
    expect(res.body.data.paymentMethod).toBe('Razorpay');
    expect(res.body.data.paymentStatus).toBe('Pending');
  });

  it('rejects unsupported non-gateway Card/UPI/Stripe shortcuts on /orders/confirm', async () => {
    for (const method of ['Card', 'UPI', 'Stripe']) {
      const res = await request(app)
        .post('/api/v1/orders/confirm')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          items: [{ productId: testProductId, quantity: 1 }],
          paymentMethod: method,
        });

      expect(res.statusCode).toEqual(400);
      expect(res.body.success).toBe(false);
    }
  });

  it('allows COD orders and defaults paymentStatus to Pending', async () => {
    expect(Order.schema.path('paymentStatus').options.default).toBe('Pending');

    const res = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 1 }],
        paymentMethod: 'COD',
      });

    expect(res.statusCode).toEqual(201);
    expect(res.body.data.paymentMethod).toBe('COD');
    expect(res.body.data.paymentStatus).toBe('Pending');
  });
});
