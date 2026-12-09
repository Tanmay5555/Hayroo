import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import Cart from '../models/Cart.js';
import Coupon from '../models/Coupon.js';
import Order from '../models/Order.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 1.4 — Cart Coupon Persistence, Server Coupon Subtotal & Order Coupon Application (BUG-05/06)', () => {
  let customerToken = '';
  let testProductId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Cart.deleteMany({}),
      Coupon.deleteMany({}),
      Order.deleteMany({}),
    ]);

    const customer = new User({
      fullName: 'Coupon Buyer',
      email: 'couponbuyer@example.com',
      phoneNumber: '+919876543250',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const sellerUser = new User({
      fullName: 'Coupon Seller',
      email: 'couponseller@example.com',
      phoneNumber: '+919888800050',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Coupon Store',
      businessEmail: 'couponseller@example.com',
      businessPhone: '+919888800050',
      storeSlug: 'coupon-store',
      commissionPercent: 10,
      isApproved: true,
    });

    const category = await Category.create({
      name: 'Phase1.4 Deals',
      slug: 'p14-deals',
      commissionPercent: 10,
    });

    const prod = await Product.create({
      title: 'Coupon Studio Monitor',
      slug: 'coupon-studio-monitor',
      brand: 'AudioTest',
      category: 'Phase1.4 Deals',
      categoryRef: category._id,
      sellerId: sellerProfile._id,
      price: 2000,
      mrp: 2500,
      stock: 20,
      imageLight: '/favicon.svg',
      description: 'Coupon verification test item',
    });
    testProductId = prod._id.toString();

    await Coupon.create([
      {
        code: 'HAYROO10',
        discountPercent: 10,
        minOrderAmount: 500,
        maxDiscountAmount: 500,
        expiresAt: new Date(Date.now() + 86400000),
        isActive: true,
      },
      {
        code: 'EXPIRED50',
        discountPercent: 50,
        minOrderAmount: 0,
        expiresAt: new Date(Date.now() - 86400000),
        isActive: true,
      },
    ]);
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('rejects POST /coupons/apply when cart/subtotal is missing instead of returning NaN', async () => {
    const res = await request(app)
      .post('/api/v1/coupons/apply')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: 'HAYROO10' });

    expect(res.statusCode).toEqual(400);
    expect(Number.isNaN(res.body?.data?.discountAmount)).toBe(false);
  });

  it('persists couponCode and discountAmount on Cart schema and computes discount from server cart', async () => {
    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ productId: testProductId, quantity: 2 });

    // Client passes tampered cartSubtotal=99999, server must compute from DB cart (2 * 2000 = 4000 -> 10% = 400)
    const applyRes = await request(app)
      .post('/api/v1/coupons/apply')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: 'HAYROO10', cartSubtotal: 99999 });

    expect(applyRes.statusCode).toEqual(200);
    expect(applyRes.body.data.discountAmount).toBe(400);

    const cartRes = await request(app)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${customerToken}`);

    expect(cartRes.statusCode).toEqual(200);
    expect(cartRes.body.data.couponCode).toBe('HAYROO10');
    expect(cartRes.body.data.summary.discountTotal).toBe(400);
  });

  it('applies couponCode during POST /orders and rejects expired coupons', async () => {
    const expRes = await request(app)
      .post('/api/v1/coupons/apply')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: 'EXPIRED50' });
    expect(expRes.statusCode).toEqual(400);

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 2 }],
        paymentMethod: 'COD',
        couponCode: 'HAYROO10',
      });

    expect(orderRes.statusCode).toEqual(201);
    expect(orderRes.body.data.subtotal).toBe(4000);
    expect(orderRes.body.data.discountAmount).toBe(400);
    expect(orderRes.body.data.grandTotal).toBe(3600);
  });
});
