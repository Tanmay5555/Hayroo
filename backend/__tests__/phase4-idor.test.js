import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Cart from '../models/Cart.js';
import ChatSession from '../models/ChatSession.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 4.1 — Delivery IDOR, Chat Session Ownership & Guest Cart Rejection (BUG-15)', () => {
  let customerToken = '';
  let otherCustomerToken = '';
  let courierAToken = '';
  let courierBToken = '';
  let subOrderId = '';
  let subOrderNumber = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Category.deleteMany({}),
      Product.deleteMany({}),
      Order.deleteMany({}),
      Cart.deleteMany({}),
      ChatSession.deleteMany({}),
    ]);

    const customer = new User({
      fullName: 'Buyer One',
      email: 'idorbuyer1@example.com',
      phoneNumber: '+919876543291',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const otherCustomer = new User({
      fullName: 'Buyer Two',
      email: 'idorbuyer2@example.com',
      phoneNumber: '+919876543292',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await otherCustomer.setPassword('password123');
    await otherCustomer.save();
    otherCustomerToken = generateTokens(otherCustomer).accessToken;

    const courierA = new User({
      fullName: 'Courier Alpha',
      email: 'couriera@example.com',
      phoneNumber: '+919999911111',
      role: 'DELIVERY_PARTNER',
      isPhoneVerified: true,
    });
    await courierA.setPassword('courier123');
    await courierA.save();
    courierAToken = generateTokens(courierA).accessToken;

    const courierB = new User({
      fullName: 'Courier Beta',
      email: 'courierb@example.com',
      phoneNumber: '+919999922222',
      role: 'DELIVERY_PARTNER',
      isPhoneVerified: true,
    });
    await courierB.setPassword('courier123');
    await courierB.save();
    courierBToken = generateTokens(courierB).accessToken;

    const sellerUser = new User({
      fullName: 'IDOR Seller',
      email: 'idorseller@example.com',
      phoneNumber: '+919888800091',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'IDOR Test Store',
      businessEmail: 'idorseller@example.com',
      businessPhone: '+919888800091',
      storeSlug: 'idor-test-store',
      commissionPercent: 10,
      isApproved: true,
    });

    const category = await Category.create({
      name: 'Electronics',
      slug: 'electronics-p4',
      commissionPercent: 10,
      isActive: true,
    });

    const product = await Product.create({
      title: 'Wireless Audio DAC',
      slug: 'wireless-audio-dac-p4',
      description: 'Phase 4 IDOR product',
      category: category.name,
      categoryId: category._id,
      sellerId: sellerProfile._id,
      price: 2999,
      mrp: 3499,
      stock: 10,
      imageLight: 'https://example.com/dac.jpg',
      isActive: true,
    });

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: product._id.toString(), quantity: 1 }],
        paymentMethod: 'COD',
        shippingAddress: {
          fullName: 'Buyer One',
          phone: '9876543291',
          addressLine1: '10 MG Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
        },
      });
    expect(orderRes.status).toBe(201);
    const createdSub = orderRes.body.data.subOrders[0];
    subOrderId = createdSub._id;
    subOrderNumber = createdSub.subOrderNumber;

    // Assign sub-order strictly to Courier Alpha
    await Order.updateOne(
      { 'subOrders._id': subOrderId },
      {
        $set: {
          'subOrders.$.shipment.assignedTo': courierA._id,
          'subOrders.$.shipment.assignedAgentName': courierA.fullName,
        },
      }
    );
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('prevents Courier Beta from viewing or mutating shipments assigned to Courier Alpha', async () => {
    const manifestB = await request(app)
      .get('/api/v1/delivery/manifest')
      .set('Authorization', `Bearer ${courierBToken}`);
    expect(manifestB.status).toBe(200);
    expect(
      manifestB.body.data.packages.some((p) => p.orderNumber === subOrderNumber)
    ).toBe(false);

    const failVerifyB = await request(app)
      .post(`/api/v1/delivery/shipments/${subOrderId}/verify-otp-delivery`)
      .set('Authorization', `Bearer ${courierBToken}`)
      .send({ deliveryOtp: '4912' });
    expect(failVerifyB.status).toBe(403);

    const failReportB = await request(app)
      .post(`/api/v1/delivery/shipments/${subOrderId}/report-failure`)
      .set('Authorization', `Bearer ${courierBToken}`)
      .send({ reason: 'Tamper attempt' });
    expect(failReportB.status).toBe(403);

    const manifestA = await request(app)
      .get('/api/v1/delivery/manifest')
      .set('Authorization', `Bearer ${courierAToken}`);
    expect(manifestA.status).toBe(200);
    expect(
      manifestA.body.data.packages.some((p) => p.orderNumber === subOrderNumber)
    ).toBe(true);
  });

  it('enforces chat session ownership and blocks cross-user/anonymous snooping', async () => {
    const chatRes = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ sessionId: 'chat-owner-secret-123', message: 'Recommend wireless audio' });
    expect(chatRes.status).toBe(200);

    const otherUserHistory = await request(app)
      .get('/api/v1/chat/history/chat-owner-secret-123')
      .set('Authorization', `Bearer ${otherCustomerToken}`);
    expect(otherUserHistory.status).toBe(403);

    const anonHistory = await request(app)
      .get('/api/v1/chat/history/chat-owner-secret-123');
    expect(anonHistory.status).toBe(403);

    const crossPost = await request(app)
      .post('/api/v1/chat')
      .set('Authorization', `Bearer ${otherCustomerToken}`)
      .send({ sessionId: 'chat-owner-secret-123', message: 'Hijack session' });
    expect(crossPost.status).toBe(403);
  });

  it('rejects unauthenticated cart requests missing a unique guest session ID', async () => {
    const missingHeaderRes = await request(app).get('/api/v1/cart');
    expect(missingHeaderRes.status).toBe(400);

    const sharedFallbackRes = await request(app)
      .get('/api/v1/cart')
      .set('X-Guest-Session-Id', 'guest-session');
    expect(sharedFallbackRes.status).toBe(400);

    const uniqueGuestRes = await request(app)
      .get('/api/v1/cart')
      .set('X-Guest-Session-Id', 'guest-unique-client-987654');
    expect(uniqueGuestRes.status).toBe(200);
  });
});
