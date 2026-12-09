import Coupon from '../models/Coupon.js';
import Cart from '../models/Cart.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';

// @desc    Validate and apply coupon against server-side cart subtotal
// @route   POST /api/v1/coupons/apply
export const applyCoupon = asyncHandler(async (req, res) => {
  const { code, cartSubtotal } = req.body;

  if (!code || typeof code !== 'string' || !code.trim()) {
    return sendError(res, 400, 'Coupon code is required');
  }

  const normalizedCode = code.trim().toUpperCase();
  const coupon = await Coupon.findOne({ code: normalizedCode, isActive: true });
  if (!coupon) return sendError(res, 404, 'Invalid or expired coupon code');

  if (coupon.expiresAt && new Date() > new Date(coupon.expiresAt)) {
    return sendError(res, 400, 'This coupon code has expired');
  }

  // Always compute subtotal from DB cart when cart items exist
  const userId = req.user?._id;
  const guestSessionId = req.headers['x-guest-session-id'] || req.body?.sessionId;

  let cart = null;
  if (userId) {
    cart = await Cart.findOne({ user: userId }).populate('items.product');
  } else if (guestSessionId) {
    cart = await Cart.findOne({ guestSessionId }).populate('items.product');
  }

  let effectiveSubtotal = 0;
  if (cart && Array.isArray(cart.items) && cart.items.length > 0) {
    effectiveSubtotal = cart.items.reduce(
      (sum, item) => sum + Number(item.product?.price || item.price || 0) * Number(item.quantity || 1),
      0
    );
  } else {
    const parsedClientSubtotal = Number(cartSubtotal);
    if (!Number.isFinite(parsedClientSubtotal) || parsedClientSubtotal <= 0) {
      return sendError(res, 400, 'Cannot apply coupon to an empty cart');
    }
    effectiveSubtotal = parsedClientSubtotal;
  }

  if (coupon.minOrderAmount && effectiveSubtotal < coupon.minOrderAmount) {
    return sendError(
      res,
      400,
      `Minimum order amount for code ${coupon.code} is ₹${coupon.minOrderAmount}`
    );
  }

  let discountAmount = (effectiveSubtotal * coupon.discountPercent) / 100;
  if (coupon.maxDiscountAmount && discountAmount > coupon.maxDiscountAmount) {
    discountAmount = coupon.maxDiscountAmount;
  }
  const roundedDiscount = Math.round(discountAmount);

  if (cart) {
    cart.couponCode = coupon.code;
    cart.discountAmount = roundedDiscount;
    cart.coupon = {
      code: coupon.code,
      discountPercent: coupon.discountPercent,
    };
    await cart.save();
  }

  return sendResponse(res, 200, `Coupon ${coupon.code} applied successfully!`, {
    code: coupon.code,
    discountPercent: coupon.discountPercent,
    discountAmount: roundedDiscount,
    subtotal: effectiveSubtotal,
  });
});

// @desc    Admin CRUD coupons
export const getCoupons = asyncHandler(async (req, res) => {
  const coupons = await Coupon.find().sort({ createdAt: -1 });
  return sendResponse(res, 200, 'Coupons fetched', coupons);
});

export const createCoupon = asyncHandler(async (req, res) => {
  const { code, discountPercent, minOrderAmount, expiresAt } = req.body;
  const coupon = await Coupon.create({
    code: code.toUpperCase(),
    discountPercent,
    minOrderAmount: minOrderAmount || 0,
    expiresAt: expiresAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  });
  return sendResponse(res, 201, 'Coupon created', coupon);
});

export const deleteCoupon = asyncHandler(async (req, res) => {
  await Coupon.findByIdAndDelete(req.params.id);
  return sendResponse(res, 200, 'Coupon deleted');
});
