import mongoose from 'mongoose';
import assert from 'node:assert/strict';

const BASE_URL = (process.env.STAGING_API_URL || 'http://127.0.0.1:5050/api/v1').replace(/\/+$/, '');
const HEALTH_URL = BASE_URL.replace(/\/api\/v1$/, '/health');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/hayroo_staging';

const timedFetch = async (url, options = {}) => {
  const start = performance.now();
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ms: Math.round(performance.now() - start), body };
};

async function run() {
  console.log(`Target API: ${BASE_URL}`);

  // 1. 3x Burst Load Check across Health, Products Catalog & Pincode Serviceability
  const burstSize = 45;
  console.log(`Running ${burstSize}-request concurrent burst across catalog/serviceability/health...`);
  const burstPromises = [];
  for (let i = 0; i < burstSize; i += 1) {
    const mod = i % 3;
    if (mod === 0) burstPromises.push(timedFetch(HEALTH_URL));
    else if (mod === 1) burstPromises.push(timedFetch(`${BASE_URL}/products?limit=12`));
    else burstPromises.push(timedFetch(`${BASE_URL}/serviceability?pincode=560038`));
  }

  const burstResults = await Promise.all(burstPromises);
  const failures = burstResults.filter((r) => r.status >= 400);
  const latencies = burstResults.map((r) => r.ms).sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || latencies[latencies.length - 1];
  const avgMs = Math.round(latencies.reduce((s, v) => s + v, 0) / latencies.length);
  console.log(`Burst result: ${burstResults.length - failures.length}/${burstResults.length} OK | avg=${avgMs}ms | p95=${p95}ms`);
  assert.equal(failures.length, 0, 'All burst read requests must return < 400');

  // 2. Concurrent Last-Unit Stock Race Test (10 parallel buyers racing for stock=1)
  await mongoose.connect(MONGODB_URI);
  const Product = mongoose.connection.collection('products');
  const raceProd = await Product.findOne({ isPublished: true, price: { $gte: 500 } });
  assert.ok(raceProd, 'Seeded product required in staging DB');

  const originalStock = raceProd.stock;
  await Product.updateOne({ _id: raceProd._id }, { $set: { stock: 1, variants: [] } });

  try {
    const loginRes = await timedFetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rohan@gmail.com', password: 'password123' }),
    });
    assert.equal(loginRes.status, 200, 'Customer login must succeed on staging');
    const token = loginRes.body.data.accessToken;

    console.log(`Racing 10 parallel POST /orders for 1 remaining unit of "${raceProd.title}"...`);
    const racePromises = Array.from({ length: 10 }, (_, idx) =>
      timedFetch(`${BASE_URL}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `race-${Date.now()}-${idx}`,
        },
        body: JSON.stringify({
          items: [{ productId: raceProd._id.toString(), quantity: 1 }],
          paymentMethod: 'COD',
          shippingAddress: {
            fullName: 'Rohan Sharma',
            phone: '9876543210',
            addressLine1: 'Flat 402, Green Acres Apt',
            city: 'Bangalore',
            state: 'Karnataka',
            postalCode: '560038',
          },
        }),
      })
    );

    const raceResults = await Promise.all(racePromises);
    const created = raceResults.filter((r) => r.status === 201);
    const rejected = raceResults.filter((r) => r.status === 400);
    const postProduct = await Product.findOne({ _id: raceProd._id });

    console.log(`Last-unit race result: created=${created.length}, rejected_400=${rejected.length}, remainingStock=${postProduct.stock}`);
    assert.equal(created.length, 1, 'Strictly ONE concurrent order may succeed for last unit');
    assert.equal(rejected.length, 9, 'Remaining 9 concurrent buyers must get 400 Insufficient stock');
    assert.equal(postProduct.stock, 0, 'Remaining stock must be exactly 0 (never negative)');
  } finally {
    await Product.updateOne({ _id: raceProd._id }, { $set: { stock: originalStock } });
    await mongoose.disconnect();
  }

  console.log('ALL LOAD & LAST-UNIT CONCURRENCY CHECKS PASSED.');
}

run().catch((err) => {
  console.error('Load/Concurrency Check FAILED:', err);
  process.exit(1);
});
