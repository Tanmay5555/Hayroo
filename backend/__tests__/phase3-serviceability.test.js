import request from 'supertest';
import mongoose from 'mongoose';
import { jest, beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import app from '../app.js';
import { connectDB } from '../config/db.js';
import {
  FREE_SHIPPING_THRESHOLD,
  STANDARD_SHIPPING_FEE,
} from '../config/commerceConstants.js';

jest.setTimeout(25000);

describe('Phase 3.2 — Pincode Serviceability & Unified Shipping Constants', () => {
  beforeAll(async () => {
    await connectDB();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('exports consistent shared shipping constants matching ₹999 threshold', () => {
    expect(FREE_SHIPPING_THRESHOLD).toBe(999);
    expect(STANDARD_SHIPPING_FEE).toBe(99);
  });

  it('returns 400 when pincode is missing or invalid format', async () => {
    const missingRes = await request(app).get('/api/v1/serviceability');
    expect(missingRes.status).toBe(400);

    const shortRes = await request(app).get('/api/v1/serviceability?pincode=123');
    expect(shortRes.status).toBe(400);

    const zeroLeadRes = await request(app).get('/api/v1/serviceability?pincode=000000');
    expect(zeroLeadRes.status).toBe(400);
  });

  it('returns serviceability, delivery ETA, and COD details for metro pincode 560038', async () => {
    const res = await request(app).get('/api/v1/serviceability?pincode=560038');
    expect(res.status).toBe(200);
    expect(res.body.data.pincode).toBe('560038');
    expect(res.body.data.serviceable).toBe(true);
    expect(res.body.data.codAvailable).toBe(true);
    expect(res.body.data.freeShippingThreshold).toBe(FREE_SHIPPING_THRESHOLD);
    expect(res.body.data.estimatedDays).toMatch(/1-2|2-3/);
  });

  it('returns regional delivery window for Northeast pincode 795001', async () => {
    const res = await request(app).get('/api/v1/serviceability?pincode=795001');
    expect(res.status).toBe(200);
    expect(res.body.data.serviceable).toBe(true);
    expect(res.body.data.estimatedDays).toContain('5-7');
  });
});
