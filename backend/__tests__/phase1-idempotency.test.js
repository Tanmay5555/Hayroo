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

describe('Phase 1.2 — Idempotency, Concurrency & Order ID Entropy (BUG-07)', () => {
  let buyerOneToken = '';
  let buyerTwoToken = '';
  let singleUnitProductId = '';
  let multiUnitProductId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Order.deleteMany({}),
    ]);

    const buyer1 = new User({
      fullName: 'Idemp Buyer 1',
      email: 'idemp1@example.com',
      phoneNumber: '+919876543230',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await buyer1.setPassword('password123');
    await buyer1.save();
    buyerOneToken = generateTokens(buyer1).accessToken;

    const buyer2 = new User({
      fullName: 'Idemp Buyer 2',
      email: 'idemp2@example.com',
      phoneNumber: '+919876543231',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await buyer2.setPassword('password123');
    await buyer2.save();
    buyerTwoToken = generateTokens(buyer2).accessToken;

    const sellerUser = new User({
      fullName: 'Idemp Seller',
      email: 'idempseller@example.com',
      phoneNumber: '+919888800030',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Idemp Store',
      businessEmail: 'idempseller@example.com',
      businessPhone: '+919888800030',
      storeSlug: 'idemp-store',
      isApproved: true,
    });

    const category = await Category.create({
      name: 'Phase1.2 Gadgets',
      slug: 'p12-gadgets',
      commissionPercent: 10,
    });

    const singleProd = await Product.create({
      title: 'Limited Last Unit Watch',
      slug: 'limited-last-unit-watch',
      brand: 'ChronoTest',
      category: 'Phase1.2 Gadgets',
      categoryRef: category._id,
      sellerId: sellerProfile._id,
      price: 4999,
      mrp: 5999,
      stock: 1,
      imageLight: '/favicon.svg',
      description: 'Only 1 unit available',
    });
    singleUnitProductId = singleProd._id.toString();

    const multiProd = await Product.create({
      title: 'Steady Stock Keyboard',
      slug: 'steady-stock-keyboard',
      brand: 'KeyTest',
      category: 'Phase1.2 Gadgets',
      categoryRef: category._id,
      sellerId: sellerProfile._id,
      price: 2999,
      mrp: 3499,
      stock: 10,
      imageLight: '/favicon.svg',
      description: '10 units available',
    });
    multiUnitProductId = multiProd._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('returns the existing order on duplicate Idempotency-Key without double-charging stock', async () => {
    const idempKey = 'idem-checkout-key-0001';

    const firstRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${buyerOneToken}`)
      .set('Idempotency-Key', idempKey)
      .send({
        items: [{ productId: multiUnitProductId, quantity: 2 }],
        paymentMethod: 'COD',
      });

    expect(firstRes.statusCode).toEqual(201);
    const firstOrderId = firstRes.body.data.orderId;
    expect(firstOrderId).toMatch(/^APX-\d{8}-[A-F0-9]{6,}$/);

    const replayRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${buyerOneToken}`)
      .set('Idempotency-Key', idempKey)
      .send({
        items: [{ productId: multiUnitProductId, quantity: 2 }],
        paymentMethod: 'COD',
      });

    expect([200, 201]).toContain(replayRes.statusCode);
    expect(replayRes.body.data.orderId).toBe(firstOrderId);

    const updatedProd = await Product.findById(multiUnitProductId);
    expect(updatedProd.stock).toBe(8); // Decremented only once (10 - 2)
  });

  it('allows only ONE winner when two buyers concurrently purchase the last unit in stock', async () => {
    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${buyerOneToken}`)
        .set('Idempotency-Key', 'last-unit-a')
        .send({ items: [{ productId: singleUnitProductId, quantity: 1 }], paymentMethod: 'COD' }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${buyerTwoToken}`)
        .set('Idempotency-Key', 'last-unit-b')
        .send({ items: [{ productId: singleUnitProductId, quantity: 1 }], paymentMethod: 'COD' }),
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort();
    expect(statuses).toEqual([201, 400]);

    const remainingProd = await Product.findById(singleUnitProductId);
    expect(remainingProd.stock).toBe(0);
  });
});
