import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import SellerKYC from '../models/SellerKYC.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 3.4 — GST-Compliant Invoice PDF Generation & Access Control', () => {
  let ownerToken = '';
  let otherUserToken = '';
  let createdOrderId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      SellerKYC.deleteMany({}),
      Category.deleteMany({}),
      Product.deleteMany({}),
      Order.deleteMany({}),
    ]);

    const owner = new User({
      fullName: 'Invoice Owner',
      email: 'invoiceowner@example.com',
      phoneNumber: '+919876543283',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await owner.setPassword('password123');
    await owner.save();
    ownerToken = generateTokens(owner).accessToken;

    const otherUser = new User({
      fullName: 'Snooping User',
      email: 'invoicesnoop@example.com',
      phoneNumber: '+919876543284',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await otherUser.setPassword('password123');
    await otherUser.save();
    otherUserToken = generateTokens(otherUser).accessToken;

    const sellerUser = new User({
      fullName: 'GST Seller',
      email: 'gstseller@example.com',
      phoneNumber: '+919888800083',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Hayroo Tech Electronics Pvt Ltd',
      businessEmail: 'gstseller@example.com',
      businessPhone: '+919888800083',
      storeSlug: 'hayroo-tech-electronics',
      commissionPercent: 10,
      isApproved: true,
    });

    await SellerKYC.create({
      sellerProfileId: sellerProfile._id,
      gstinNumber: '29ABCDE1234F1Z5',
      panNumber: 'ABCDE1234F',
      bankAccountNumber: '123456789012',
      bankIfscCode: 'HDFC0001234',
      bankAccountName: 'Hayroo Tech Electronics',
      businessAddress: {
        street: '88 Residency Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560025',
      },
      status: 'APPROVED',
    });

    const category = await Category.create({
      name: 'Phase3 Audio GST',
      slug: 'phase3-audio-gst',
      commissionPercent: 10,
      isActive: true,
    });

    const product = await Product.create({
      title: 'Studio DAC Amplifier',
      slug: 'studio-dac-amp-p3',
      description: 'GST invoice test item',
      category: category.name,
      categoryId: category._id,
      sellerId: sellerProfile._id,
      hsnCode: '85184000',
      price: 2360,
      mrp: 2999,
      stock: 10,
      imageLight: 'https://example.com/dac.jpg',
      isActive: true,
    });

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        items: [{ productId: product._id.toString(), quantity: 1 }],
        paymentMethod: 'COD',
        shippingAddress: {
          fullName: 'Invoice Owner',
          phone: '9876543283',
          addressLine1: '14 Church Street',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
        },
      });
    expect(orderRes.status).toBe(201);
    createdOrderId = orderRes.body.data.orderId;
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('denies invoice download to another user (403 IDOR guard)', async () => {
    const res = await request(app)
      .get(`/api/v1/orders/${createdOrderId}/invoice`)
      .set('Authorization', `Bearer ${otherUserToken}`);
    expect(res.status).toBe(403);
  });

  it('returns structured GST invoice metadata with GSTIN, HSN, and CGST/SGST tax split', async () => {
    const res = await request(app)
      .get(`/api/v1/orders/${createdOrderId}/invoice?format=json`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.invoiceNumber).toContain(createdOrderId);
    expect(res.body.data.sellers[0].gstin).toBe('29ABCDE1234F1Z5');
    expect(res.body.data.items[0].hsnCode).toBe('85184000');
    expect(res.body.data.taxBreakup.taxType).toBe('CGST_SGST');
    expect(res.body.data.taxBreakup.cgst).toBeGreaterThan(0);
    expect(res.body.data.taxBreakup.sgst).toBeGreaterThan(0);
    expect(res.body.data.taxBreakup.igst).toBe(0);
  });

  it('returns downloadable valid PDF bytes containing invoice details and seller GSTIN', async () => {
    const res = await request(app)
      .get(`/api/v1/orders/${createdOrderId}/invoice`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain(`${createdOrderId}.pdf`);
    const pdfText = res.body.toString('latin1');
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('29ABCDE1234F1Z5');
    expect(pdfText).toContain('85184000');
    expect(pdfText).toContain(createdOrderId);
    expect(pdfText.trim().endsWith('%%EOF')).toBe(true);
  });
});
