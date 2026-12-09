import crypto from 'crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import SellerLedger from '../models/SellerLedger.js';
import Order from '../models/Order.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 1.1 — Real Razorpay Flow, Webhooks & Pending Order Expiry (BUG-01)', () => {
  let customerToken = '';
  let otherCustomerToken = '';
  let testProductId = '';
  let testSellerProfileId = '';

  const TEST_SECRET = 'rzp_test_secret_hayroo_123456';
  const TEST_WEBHOOK_SECRET = 'whsec_test_hayroo_123456';

  const signPayment = (rzpOrderId, rzpPaymentId) =>
    crypto.createHmac('sha256', TEST_SECRET).update(`${rzpOrderId}|${rzpPaymentId}`).digest('hex');

  const signWebhook = (payloadStr) =>
    crypto.createHmac('sha256', TEST_WEBHOOK_SECRET).update(payloadStr).digest('hex');

  beforeAll(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_hayroo_key';
    process.env.RAZORPAY_KEY_SECRET = TEST_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;

    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      SellerLedger.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Order.deleteMany({}),
    ]);

    const customer = new User({
      fullName: 'Phase1 Buyer',
      email: 'p1buyer@example.com',
      phoneNumber: '+919876543220',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const otherCustomer = new User({
      fullName: 'Other Buyer',
      email: 'p1other@example.com',
      phoneNumber: '+919876543221',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await otherCustomer.setPassword('password123');
    await otherCustomer.save();
    otherCustomerToken = generateTokens(otherCustomer).accessToken;

    const sellerUser = new User({
      fullName: 'Phase1 Seller',
      email: 'p1seller@example.com',
      phoneNumber: '+919888800020',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Phase1 Tech Store',
      businessEmail: 'p1seller@example.com',
      businessPhone: '+919888800020',
      storeSlug: 'p1-tech-store',
      commissionPercent: 10,
      isApproved: true,
    });
    testSellerProfileId = sellerProfile._id.toString();

    const category = await Category.create({
      name: 'Phase1 Electronics',
      slug: 'p1-electronics',
      commissionPercent: 10,
    });

    const product = await Product.create({
      title: 'Phase1 Gaming Mouse',
      slug: 'p1-gaming-mouse',
      brand: 'HyperTest',
      category: 'Phase1 Electronics',
      categoryRef: category._id,
      sellerId: sellerProfile._id,
      price: 2500,
      mrp: 3000,
      stock: 10,
      imageLight: '/favicon.svg',
      description: 'Test product for Razorpay flow',
    });
    testProductId = product._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('creates a Razorpay order as Pending (not Paid), returns gateway order from server total, and defers escrow credit', async () => {
    const res = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 2, price: 1 }],
        paymentMethod: 'Razorpay',
      });

    expect(res.statusCode).toEqual(201);
    expect(res.body.data.paymentMethod).toBe('Razorpay');
    expect(res.body.data.paymentStatus).toBe('Pending');
    expect(res.body.data.grandTotal).toBe(5000);
    expect(res.body.data.razorpayOrderId).toBeDefined();
    expect(res.body.data.razorpayKey).toBe('rzp_test_hayroo_key');

    const sellerAfterPending = await SellerProfile.findById(testSellerProfileId);
    expect(sellerAfterPending.unsettledEscrowBalance).toBe(0);
  });

  it('rejects tampered payment verification signature and enforces orderId ownership on create-order', async () => {
    const order = await Order.findOne({ paymentMethod: 'Razorpay', paymentStatus: 'Pending' });
    expect(order).toBeTruthy();

    // Another user cannot regenerate Razorpay order for someone else's order
    const idorRetry = await request(app)
      .post('/api/v1/payments/razorpay/create-order')
      .set('Authorization', `Bearer ${otherCustomerToken}`)
      .send({ orderId: order._id.toString(), amount: 1 });
    expect(idorRetry.statusCode).toEqual(403);

    // Owner retries with tampered client amount -> backend ignores client amount and uses grandTotal
    const retryRes = await request(app)
      .post('/api/v1/payments/razorpay/create-order')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order._id.toString(), amount: 1 });
    expect(retryRes.statusCode).toEqual(200);
    expect(retryRes.body.data.amount).toBe(500000); // 5000 INR in paise

    // Invalid signature must fail
    const badVerify = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: order._id.toString(),
        razorpayOrderId: retryRes.body.data.orderId,
        razorpayPaymentId: 'pay_bad_sig_001',
        razorpaySignature: 'invalid_hmac_signature',
      });
    expect(badVerify.statusCode).toEqual(400);

    const stillPending = await Order.findById(order._id);
    expect(stillPending.paymentStatus).toBe('Pending');
  });

  it('verifies valid signature, credits seller escrow once, and blocks payment ID reuse across orders', async () => {
    const order = await Order.findOne({ paymentMethod: 'Razorpay', paymentStatus: 'Pending' });
    const paymentId = 'pay_valid_real_001';
    const sig = signPayment(order.razorpayOrderId, paymentId);

    const verifyRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: order._id.toString(),
        razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      });

    expect(verifyRes.statusCode).toEqual(200);
    expect(verifyRes.body.data.verified).toBe(true);

    const paidOrder = await Order.findById(order._id);
    expect(paidOrder.paymentStatus).toBe('Paid');
    expect(paidOrder.orderStatus).toBe('Processing');
    expect(paidOrder.razorpayPaymentId).toBe(paymentId);

    const sellerAfterPaid = await SellerProfile.findById(testSellerProfileId);
    expect(sellerAfterPaid.unsettledEscrowBalance).toBe(4500); // 5000 - 10% commission

    // Replay verify on same order is idempotent (does not double credit escrow)
    const replayRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: order._id.toString(),
        razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      });
    expect(replayRes.statusCode).toEqual(200);
    const sellerAfterReplay = await SellerProfile.findById(testSellerProfileId);
    expect(sellerAfterReplay.unsettledEscrowBalance).toBe(4500);

    // Reusing same razorpayPaymentId on a second order must fail
    const secondOrderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 1 }],
        paymentMethod: 'Razorpay',
      });
    expect(secondOrderRes.statusCode).toEqual(201);

    const secondOrder = secondOrderRes.body.data;
    const reuseSig = signPayment(secondOrder.razorpayOrderId, paymentId);
    const reuseRes = await request(app)
      .post('/api/v1/payments/razorpay/verify')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: secondOrder._id,
        razorpayOrderId: secondOrder.razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: reuseSig,
      });
    expect(reuseRes.statusCode).toEqual(409);
  });

  it('verifies Razorpay webhook signature and settles payment.captured idempotently', async () => {
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 1 }],
        paymentMethod: 'Razorpay',
      });
    const order = orderRes.body.data;

    const webhookPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_webhook_captured_002',
            order_id: order.razorpayOrderId,
            amount: 250000,
            status: 'captured',
          },
        },
      },
    });

    // Reject invalid webhook signature
    const badWh = await request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .set('x-razorpay-signature', 'bad_sig')
      .set('Content-Type', 'application/json')
      .send(webhookPayload);
    expect(badWh.statusCode).toEqual(400);

    // Accept valid webhook signature
    const validWh = await request(app)
      .post('/api/v1/payments/razorpay/webhook')
      .set('x-razorpay-signature', signWebhook(webhookPayload))
      .set('Content-Type', 'application/json')
      .send(webhookPayload);
    expect(validWh.statusCode).toEqual(200);

    const updated = await Order.findById(order._id);
    expect(updated.paymentStatus).toBe('Paid');
    expect(updated.razorpayPaymentId).toBe('pay_webhook_captured_002');
  });

  it('expires stale Pending online orders after 30 minutes and restores stock', async () => {
    const { expirePendingOnlineOrders } = await import('../services/orderExpiryJob.js');
    const prodBefore = await Product.findById(testProductId);
    const stockBefore = prodBefore.stock;

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: testProductId, quantity: 2 }],
        paymentMethod: 'Razorpay',
      });
    const pendingOrder = orderRes.body.data;

    const prodReserved = await Product.findById(testProductId);
    expect(prodReserved.stock).toBe(stockBefore - 2);

    // Backdate paymentExpiresAt by 35 minutes
    await Order.findByIdAndUpdate(pendingOrder._id, {
      paymentExpiresAt: new Date(Date.now() - 35 * 60 * 1000),
    });

    const expiredCount = await expirePendingOnlineOrders();
    expect(expiredCount).toBeGreaterThanOrEqual(1);

    const expiredOrder = await Order.findById(pendingOrder._id);
    expect(expiredOrder.orderStatus).toBe('Cancelled');
    expect(expiredOrder.paymentStatus).toBe('Failed');

    const prodRestored = await Product.findById(testProductId);
    expect(prodRestored.stock).toBe(stockBefore);
  });
});
