import request from 'supertest';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import SellerProfile from '../models/SellerProfile.js';
import User from '../models/User.js';

jest.setTimeout(35000);

describe('Phase 5.1 — Support Tickets, Newsletter Subscribe & Dynamic Sitemap SEO', () => {
  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Category.deleteMany({}),
      Product.deleteMany({}),
    ]);

    const sellerUser = new User({
      fullName: 'SEO Seller',
      email: 'seoseller@example.com',
      phoneNumber: '+919888800099',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Hayroo Official',
      businessEmail: 'seoseller@example.com',
      businessPhone: '+919888800099',
      storeSlug: 'hayroo-official',
      commissionPercent: 10,
      isApproved: true,
    });

    const cat = await Category.create({
      name: 'Electronics',
      slug: 'electronics-seo',
      commissionPercent: 10,
      isActive: true,
    });

    await Product.create({
      title: 'Noise Cancelling Headset X1',
      slug: 'noise-cancelling-headset-x1',
      description: 'SEO sitemap test product',
      category: cat.name,
      categoryId: cat._id,
      sellerId: sellerProfile._id,
      price: 4999,
      mrp: 5999,
      stock: 15,
      imageLight: 'https://example.com/headset.jpg',
      isPublished: true,
    });
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('validates and creates real support tickets on POST /api/v1/support/tickets', async () => {
    const badRes = await request(app)
      .post('/api/v1/support/tickets')
      .send({ fullName: 'A', email: 'bad', message: 'short' });
    expect(badRes.status).toBe(400);

    const res = await request(app)
      .post('/api/v1/support/tickets')
      .send({
        fullName: 'Ramesh Kumar',
        email: 'ramesh@example.com',
        phone: '9876543210',
        subject: 'Order Tracking & Delivery',
        orderNumber: 'APX-20261209-TEST1234',
        message: 'Could you share an updated courier delivery slot for my parcel?',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.ticketId).toMatch(/^SUP-/);
    expect(res.body.data.status).toBe('OPEN');
  });

  it('validates and stores idempotent newsletter subscriptions on POST /api/v1/newsletter/subscribe', async () => {
    const badRes = await request(app)
      .post('/api/v1/newsletter/subscribe')
      .send({ email: 'not-an-email' });
    expect(badRes.status).toBe(400);

    const res1 = await request(app)
      .post('/api/v1/newsletter/subscribe')
      .send({ email: 'subscriber@example.com' });
    expect([200, 201]).toContain(res1.status);
    expect(res1.body.data.email).toBe('subscriber@example.com');

    const res2 = await request(app)
      .post('/api/v1/newsletter/subscribe')
      .send({ email: 'SUBSCRIBER@example.com' });
    expect(res2.status).toBe(200);
    expect(res2.body.data.alreadySubscribed).toBe(true);
  });

  it('serves dynamic XML /sitemap.xml containing live products and policy routes', async () => {
    const res = await request(app).get('/sitemap.xml');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/xml');
    expect(res.text).toContain('<?xml version="1.0"');
    expect(res.text).toContain('https://hayroo.store/product/noise-cancelling-headset-x1');
    expect(res.text).toContain('https://hayroo.store/refund-policy');
    expect(res.text).toContain('https://hayroo.store/shipping-policy');
  });

  it('disallows /seller and /delivery in robots.txt', () => {
    const robotsPath = path.resolve(process.cwd(), '..', 'frontend', 'public', 'robots.txt');
    const altPath = path.resolve(process.cwd(), 'frontend', 'public', 'robots.txt');
    const content = fs.readFileSync(fs.existsSync(robotsPath) ? robotsPath : altPath, 'utf8');
    expect(content).toContain('Disallow: /seller');
    expect(content).toContain('Disallow: /delivery');
    expect(content).toContain('Disallow: /admin');
  });
});
