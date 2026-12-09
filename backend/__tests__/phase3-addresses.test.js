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

describe('Phase 3.3 — Unified Address Schema & 6-Digit Pincode Validation (BUG-13)', () => {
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
      fullName: 'Address Tester',
      email: 'addrtest@example.com',
      phoneNumber: '+919876543282',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const sellerUser = new User({
      fullName: 'Addr Seller',
      email: 'addrseller@example.com',
      phoneNumber: '+919888800082',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Address Warehouse',
      businessEmail: 'addrseller@example.com',
      businessPhone: '+919888800082',
      storeSlug: 'address-warehouse',
      commissionPercent: 10,
      isApproved: true,
    });

    const category = await Category.create({
      name: 'Phase3 Home',
      slug: 'phase3-home',
      commissionPercent: 10,
      isActive: true,
    });

    const product = await Product.create({
      title: 'Desk Lamp Pro',
      slug: 'desk-lamp-pro-p3',
      description: 'Address test product',
      category: category.name,
      categoryId: category._id,
      sellerId: sellerProfile._id,
      price: 1299,
      mrp: 1599,
      stock: 10,
      imageLight: 'https://example.com/lamp.jpg',
      isActive: true,
    });
    testProductId = product._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('rejects saved address with invalid pincode (not 6 digits or starting with 0)', async () => {
    const shortRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressLine1: '100ft Road Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560',
      });
    expect(shortRes.status).toBe(400);

    const zeroRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressLine1: '100ft Road Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '012345',
      });
    expect(zeroRes.status).toBe(400);
  });

  it('stores canonical addressLine1 and postalCode cleanly on POST /users/addresses', async () => {
    const res = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        fullName: 'Address Tester',
        phoneNumber: '9876543282',
        addressLine1: '42 12th Main Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
      });

    expect(res.status).toBe(201);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].addressLine1).toBe('42 12th Main Indiranagar');
    expect(res.body.data[0].postalCode).toBe('560038');
  });

  it('rejects invalid shippingAddress pincode and persists canonical addressLine1/postalCode on POST /orders', async () => {
    const invalidOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 1 }],
        paymentMethod: 'COD',
        shippingAddress: {
          fullName: 'Address Tester',
          phone: '9876543282',
          addressLine1: '42 12th Main Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '56',
        },
      });
    expect(invalidOrder.status).toBe(400);

    const validOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 1 }],
        paymentMethod: 'COD',
        shippingAddress: {
          fullName: 'Address Tester',
          phone: '9876543282',
          addressLine1: '42 12th Main Indiranagar',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560038',
        },
      });
    expect(validOrder.status).toBe(201);
    expect(validOrder.body.data.shippingAddress.addressLine1).toBe('42 12th Main Indiranagar');
    expect(validOrder.body.data.shippingAddress.postalCode).toBe('560038');
    expect(validOrder.body.data.shippingAddress.street).toBe('42 12th Main Indiranagar');
    expect(validOrder.body.data.shippingAddress.pincode).toBe('560038');
  });
});
