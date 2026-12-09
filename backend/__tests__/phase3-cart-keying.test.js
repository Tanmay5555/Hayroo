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
import { generateTokens } from '../utils/jwt.js';

jest.setTimeout(35000);

describe('Phase 3.1 — Variant-Keyed Cart & Stock Cap Enforcement (BUG-12)', () => {
  let customerToken = '';
  let variantProductId = '';

  beforeAll(async () => {
    await connectDB();
    await Promise.all([
      User.deleteMany({}),
      SellerProfile.deleteMany({}),
      Product.deleteMany({}),
      Category.deleteMany({}),
      Cart.deleteMany({}),
    ]);

    const customer = new User({
      fullName: 'Variant Cart Buyer',
      email: 'variantcart@example.com',
      phoneNumber: '+919876543281',
      role: 'CUSTOMER',
      isPhoneVerified: true,
    });
    await customer.setPassword('password123');
    await customer.save();
    customerToken = generateTokens(customer).accessToken;

    const sellerUser = new User({
      fullName: 'Variant Seller',
      email: 'variantseller@example.com',
      phoneNumber: '+919888800081',
      role: 'SELLER',
      isPhoneVerified: true,
    });
    await sellerUser.setPassword('seller123');
    await sellerUser.save();

    const sellerProfile = await SellerProfile.create({
      userId: sellerUser._id,
      businessName: 'Variant Gear',
      businessEmail: 'variantseller@example.com',
      businessPhone: '+919888800081',
      storeSlug: 'variant-gear',
      commissionPercent: 10,
      isApproved: true,
    });

    const category = await Category.create({
      name: 'Phase3 Audio',
      slug: 'phase3-audio',
      commissionPercent: 10,
      isActive: true,
    });

    const product = await Product.create({
      title: 'Studio Monitor Headphones',
      slug: 'studio-monitor-headphones-p3',
      description: 'Variant cart test product',
      category: category.name,
      categoryId: category._id,
      sellerId: sellerProfile._id,
      price: 1999,
      mrp: 2499,
      stock: 5,
      imageLight: 'https://example.com/headphones.jpg',
      colors: ['Black', 'Silver'],
      sizes: ['M', 'L'],
      variants: [
        {
          sku: 'SMH-BLK-M',
          title: 'Black / M',
          attributes: { color: 'Black', size: 'M' },
          price: 1999,
          mrp: 2499,
          stock: 3,
        },
        {
          sku: 'SMH-SLV-L',
          title: 'Silver / L',
          attributes: { color: 'Silver', size: 'L' },
          price: 2199,
          mrp: 2699,
          stock: 2,
        },
      ],
      isActive: true,
    });
    variantProductId = product._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.close();
  });

  it('creates separate cart line items when selectedColor or selectedSize differs', async () => {
    const res1 = await request(app)
      .post('/api/v1/cart/add')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        productId: variantProductId,
        quantity: 1,
        selectedColor: 'Black',
        selectedSize: 'M',
      });
    expect(res1.status).toBe(200);
    expect(res1.body.data.items).toHaveLength(1);

    const res2 = await request(app)
      .post('/api/v1/cart/add')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        productId: variantProductId,
        quantity: 2,
        selectedColor: 'Silver',
        selectedSize: 'L',
      });
    expect(res2.status).toBe(200);
    expect(res2.body.data.items).toHaveLength(2);
    expect(res2.body.data.items[0].selectedColor).toBe('Black');
    expect(res2.body.data.items[1].selectedColor).toBe('Silver');
    expect(res2.body.data.items[1].quantity).toBe(2);
  });

  it('merges quantity only when productId, selectedColor, and selectedSize all match', async () => {
    const res = await request(app)
      .post('/api/v1/cart/add')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        productId: variantProductId,
        quantity: 1,
        selectedColor: 'Black',
        selectedSize: 'M',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2);
    const blackM = res.body.data.items.find(
      (item) => item.selectedColor === 'Black' && item.selectedSize === 'M'
    );
    expect(blackM?.quantity).toBe(2);
  });

  it('rejects addToCart and updateCartItem when requested quantity exceeds available stock', async () => {
    const overAddRes = await request(app)
      .post('/api/v1/cart/add')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        productId: variantProductId,
        quantity: 3, // Black/M already has 2; variant stock is 3 -> 5 exceeds 3
        selectedColor: 'Black',
        selectedSize: 'M',
      });
    expect(overAddRes.status).toBe(400);

    const cartRes = await request(app)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${customerToken}`);
    const blackMItem = cartRes.body.data.items.find(
      (item) => item.selectedColor === 'Black' && item.selectedSize === 'M'
    );
    expect(blackMItem.quantity).toBe(2);

    const overUpdateRes = await request(app)
      .put(`/api/v1/cart/items/${blackMItem._id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ quantity: 4 });
    expect(overUpdateRes.status).toBe(400);

    const verifyRes = await request(app)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${customerToken}`);
    const verifiedItem = verifyRes.body.data.items.find(
      (item) => item._id === blackMItem._id
    );
    expect(verifiedItem.quantity).toBe(2);
  });
});
