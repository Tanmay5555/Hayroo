import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import Order from '../models/Order.js';
import User from '../models/User.js';

jest.setTimeout(25000);

describe('Phase 6 — Monitoring Health Metrics & Zero-Order Velocity Alert', () => {
  beforeAll(async () => {
    await connectDB();
    await Promise.all([Order.deleteMany({}), User.deleteMany({ email: 'monbuyer@example.com' })]);
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('returns /health/metrics with uptime, memory, database state, and order velocity metrics', async () => {
    const res = await request(app).get('/health/metrics');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
    expect(typeof res.body.ordersLastHour).toBe('number');
    expect(typeof res.body.ordersLast24Hours).toBe('number');
    expect(typeof res.body.zeroOrderAlert).toBe('boolean');
  });

  it('triggers zeroOrderAlert=true when historical orders exist but zero occurred in the last hour', async () => {
    const buyer = new User({
      fullName: 'Monitor Buyer',
      email: 'monbuyer@example.com',
      phoneNumber: '+919876543299',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await buyer.setPassword('password123');
    await buyer.save();

    const oldDate = new Date(Date.now() - 3 * 60 * 60 * 1000);
    await Order.collection.insertOne({
      orderId: 'APX-OLD-ZEROCHECK',
      user: buyer._id,
      shippingAddress: {
        fullName: 'Monitor Buyer',
        phone: '9876543299',
        street: '10 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560001',
      },
      items: [],
      subOrders: [],
      paymentMethod: 'COD',
      paymentStatus: 'Pending',
      subtotal: 1000,
      grandTotal: 1000,
      createdAt: oldDate,
      updatedAt: oldDate,
    });

    const res = await request(app).get('/health/metrics');
    expect(res.status).toBe(200);
    expect(res.body.ordersLastHour).toBe(0);
    expect(res.body.ordersLast24Hours).toBe(1);
    expect(res.body.zeroOrderAlert).toBe(true);
  });
});
