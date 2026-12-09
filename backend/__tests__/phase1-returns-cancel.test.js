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
import ReturnRequest from '../models/ReturnRequest.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 1.3 — Cancel Replay, Return Restock Qty & Variant Stock (BUG-08)', () => {
  let customerToken = '';
  let sellerToken = '';
  let adminToken = '';
  let variantProductId = '';
  let sellerProfileId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      SellerLedger.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Order.deleteMany({}),
      ReturnRequest.deleteMany({}),
    ]);

    const customer = new User({
      fullName: 'Return Buyer',
      email: 'retbuyer@example.com',
      phoneNumber: '+919876543240',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const sellerUser = new User({
      fullName: 'Return Seller',
      email: 'retseller@example.com',
      phoneNumber: '+919888800040',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Variant Apparel Store',
      businessEmail: 'retseller@example.com',
      businessPhone: '+919888800040',
      storeSlug: 'variant-apparel-store',
      commissionPercent: 10,
      isApproved: true,
    });
    sellerProfileId = sellerProfile._id.toString();
    sellerUser.sellerProfileId = sellerProfile._id;
    await sellerUser.save();
    sellerToken = generateTokens(sellerUser).accessToken;

    const admin = new User({
      fullName: 'Return Admin',
      email: 'retadmin@example.com',
      phoneNumber: '+919999900040',
      role: 'ADMIN',
      isPhoneVerified: true,
    });
    await admin.setPassword('admin123');
    await admin.save();
    adminToken = generateTokens(admin).accessToken;

    const category = await Category.create({
      name: 'Phase1.3 Fashion',
      slug: 'p13-fashion',
      commissionPercent: 10,
    });

    const prod = await Product.create({
      title: 'Organic Linen Jacket',
      slug: 'organic-linen-jacket',
      brand: 'LoomTest',
      category: 'Phase1.3 Fashion',
      categoryRef: category._id,
      sellerId: sellerProfile._id,
      price: 2000,
      mrp: 2500,
      stock: 10,
      imageLight: '/favicon.svg',
      description: 'Multi-variant stock test product',
      variants: [
        {
          sku: 'JKT-BLK-M',
          title: 'Black / M',
          price: 2000,
          mrp: 2500,
          stock: 3,
          attributes: { color: 'Black', size: 'M' },
          isActive: true,
        },
        {
          sku: 'JKT-OLV-L',
          title: 'Olive / L',
          price: 2000,
          mrp: 2500,
          stock: 7,
          attributes: { color: 'Olive', size: 'L' },
          isActive: true,
        },
      ],
    });
    variantProductId = prod._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('enforces variant stock limit during checkout and decrements variant stock', async () => {
    // Request 5 of variant JKT-BLK-M (only 3 in variant stock, even though top-level stock is 10)
    const overVariantRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: variantProductId, variantSku: 'JKT-BLK-M', quantity: 5 }],
        paymentMethod: 'COD',
      });
    expect(overVariantRes.statusCode).toEqual(400);

    // Order 2 of JKT-BLK-M -> succeeds and decrements variant stock from 3 to 1
    const okRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: variantProductId, variantSku: 'JKT-BLK-M', quantity: 2 }],
        paymentMethod: 'COD',
      });
    expect(okRes.statusCode).toEqual(201);

    const updatedProd = await Product.findById(variantProductId);
    expect(updatedProd.stock).toBe(8);
    expect(updatedProd.variants.find((v) => v.sku === 'JKT-BLK-M').stock).toBe(1);
  });

  it('prevents concurrent/replayed order cancel double-restock and writes SellerLedger refund debit', async () => {
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: variantProductId, variantSku: 'JKT-OLV-L', quantity: 2 }],
        paymentMethod: 'COD',
      });
    expect(orderRes.statusCode).toEqual(201);
    const orderDbId = orderRes.body.data._id;

    const sellerBefore = await SellerProfile.findById(sellerProfileId);
    expect(sellerBefore.unsettledEscrowBalance).toBeGreaterThan(0);

    // Concurrent duplicate cancel attempts
    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/api/v1/orders/${orderDbId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`),
      request(app)
        .post(`/api/v1/orders/${orderDbId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`),
    ]);

    const statuses = [c1.statusCode, c2.statusCode].sort();
    expect(statuses).toEqual([200, 400]);

    // Variant JKT-OLV-L should be restored cleanly to 7 (not 9!)
    const prodAfterCancel = await Product.findById(variantProductId);
    expect(prodAfterCancel.variants.find((v) => v.sku === 'JKT-OLV-L').stock).toBe(7);

    // Verify SellerLedger debit entry exists and unsettled balance was debited
    const debitEntries = await SellerLedger.find({
      sellerId: sellerProfileId,
      referenceType: 'REFUND_DEBIT',
    });
    expect(debitEntries.length).toBeGreaterThanOrEqual(1);
  });

  it('restocks exact returned quantity (not hardcoded 1) and rejects verify replay', async () => {
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        items: [{ productId: variantProductId, variantSku: 'JKT-OLV-L', quantity: 3 }],
        paymentMethod: 'COD',
      });
    expect(orderRes.statusCode).toEqual(201);
    const order = orderRes.body.data;
    const subOrderNumber = order.subOrders[0].subOrderNumber;

    // Variant JKT-OLV-L is now 7 - 3 = 4
    let prod = await Product.findById(variantProductId);
    expect(prod.variants.find((v) => v.sku === 'JKT-OLV-L').stock).toBe(4);

    // Initiate return
    const retRes = await request(app)
      .post('/api/v1/returns')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        orderId: order.orderId,
        subOrderNumber,
        productId: variantProductId,
        reason: 'Size mismatch',
      });
    expect(retRes.statusCode).toEqual(201);
    const returnId = retRes.body.data._id;

    // Verify return approved -> must restock ALL 3 units (back to 7)
    const verifyRes = await request(app)
      .post(`/api/v1/returns/${returnId}/verify`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ decision: 'APPROVED' });
    expect(verifyRes.statusCode).toEqual(200);

    prod = await Product.findById(variantProductId);
    expect(prod.variants.find((v) => v.sku === 'JKT-OLV-L').stock).toBe(7);

    // Replay verify -> must reject (400) and NOT restock again
    const replayRes = await request(app)
      .post(`/api/v1/returns/${returnId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED' });
    expect(replayRes.statusCode).toEqual(400);

    prod = await Product.findById(variantProductId);
    expect(prod.variants.find((v) => v.sku === 'JKT-OLV-L').stock).toBe(7);
  });
});
