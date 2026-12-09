import Cart from '../models/Cart.js';
import Product from '../models/Product.js';
import SellerProfile from '../models/SellerProfile.js';
import Coupon from '../models/Coupon.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import { computeShippingFee } from '../config/commerceConstants.js';

const findOrCreateCart = async (userId, guestSessionId) => {
  let cart = null;
  if (userId) {
    cart = await Cart.findOne({ user: userId }).populate({
      path: 'items.product',
      populate: { path: 'sellerId', select: 'businessName storeSlug ratingAverage' },
    });
    if (!cart) {
      cart = await Cart.create({ user: userId, items: [] });
    }
  } else if (guestSessionId) {
    cart = await Cart.findOne({ guestSessionId }).populate({
      path: 'items.product',
      populate: { path: 'sellerId', select: 'businessName storeSlug ratingAverage' },
    });
    if (!cart) {
      cart = await Cart.create({ guestSessionId, items: [] });
    }
  }
  return cart;
};

// Formats cart into multi-seller groups per PRD and API spec
const formatCartResponse = (cart) => {
  if (!cart || !cart.items || cart.items.length === 0) {
    return {
      cartId: cart?._id,
      items: [],
      itemsBySeller: [],
      summary: { subtotal: 0, shippingTotal: 0, discountTotal: 0, taxEstimated: 0, grandTotal: 0 },
    };
  }

  const sellerGroups = {};
  let subtotal = 0;

  cart.items.forEach((item) => {
    const product = item.product;
    if (!product) return;

    const seller = product.sellerId || {
      _id: 'default_seller',
      businessName: 'Apex Direct Retail',
    };
    const sellerId = seller._id ? seller._id.toString() : 'default_seller';

    if (!sellerGroups[sellerId]) {
      sellerGroups[sellerId] = {
        sellerId,
        businessName: seller.businessName || 'Apex Direct',
        rating: seller.ratingAverage || 4.9,
        estimatedDelivery: '2-3 Business Days',
        sellerSubtotal: 0,
        sellerShippingFee: 0,
        items: [],
      };
    }

    const lineTotal = (item.price || product.price) * item.quantity;
    subtotal += lineTotal;
    sellerGroups[sellerId].sellerSubtotal += lineTotal;

    sellerGroups[sellerId].items.push({
      itemId: item._id,
      productId: product._id,
      title: product.title,
      slug: product.slug,
      imageLight: item.imageLight || product.imageLight,
      price: item.price || product.price,
      quantity: item.quantity,
      selectedColor: item.selectedColor,
      selectedSize: item.selectedSize,
      lineTotal,
      stockAvailable: product.stock,
    });
  });

  // Calculate seller shipping fees using shared commerce threshold constant
  let shippingTotal = 0;
  const itemsBySeller = Object.values(sellerGroups).map((group) => {
    group.sellerShippingFee = computeShippingFee(group.sellerSubtotal);
    shippingTotal += group.sellerShippingFee;
    return group;
  });

  const discountTotal = cart.discountAmount || 0;
  const taxEstimated = Number(((subtotal * 0.18) / 1.18).toFixed(2)); // 18% included GST
  const grandTotal = Math.max(0, subtotal + shippingTotal - discountTotal);

  return {
    cartId: cart._id,
    items: cart.items,
    itemsBySeller,
    couponCode: cart.couponCode || '',
    summary: {
      subtotal,
      shippingTotal,
      discountTotal,
      taxEstimated,
      grandTotal,
    },
  };
};

const resolveCartOwner = (req) => {
  if (req.user?._id) {
    return { userId: req.user._id, guestSessionId: null };
  }
  const rawSessionId = String(
    req.headers['x-guest-session-id'] || req.body?.sessionId || req.query?.sessionId || ''
  ).trim();
  if (!rawSessionId || rawSessionId.length < 8 || rawSessionId.toLowerCase() === 'guest-session') {
    return null;
  }
  return { userId: null, guestSessionId: rawSessionId };
};

// @desc    Get user/guest cart
// @route   GET /api/v1/cart
export const getCart = asyncHandler(async (req, res) => {
  const owner = resolveCartOwner(req);
  if (!owner) {
    return sendError(res, 400, 'Authentication or valid X-Guest-Session-Id header is required');
  }

  const cart = await findOrCreateCart(owner.userId, owner.guestSessionId);
  return sendResponse(res, 200, 'Cart retrieved successfully', formatCartResponse(cart));
});

const normalizeVariantAttr = (value) => String(value || '').trim().toLowerCase();

const resolveAvailableStock = (product, selectedColor = '', selectedSize = '') => {
  if (!product) return 0;
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length > 0 && (selectedColor || selectedSize)) {
    const targetColor = normalizeVariantAttr(selectedColor);
    const targetSize = normalizeVariantAttr(selectedSize);
    const matched = variants.find((v) => {
      if (v.isActive === false) return false;
      const attrs = v.attributes || {};
      const vColor = normalizeVariantAttr(attrs.color || attrs.Color || v.color);
      const vSize = normalizeVariantAttr(attrs.size || attrs.Size || v.size);
      const colorMatches = !targetColor || vColor === targetColor;
      const sizeMatches = !targetSize || vSize === targetSize;
      return colorMatches && sizeMatches;
    });
    if (matched) {
      return Math.max(0, Number(matched.stock ?? 0));
    }
  }
  return Math.max(0, Number(product.stock ?? 0));
};

// @desc    Add item to cart
// @route   POST /api/v1/cart/items (and POST /api/v1/cart/add)
export const addToCart = asyncHandler(async (req, res) => {
  const owner = resolveCartOwner(req);
  if (!owner) {
    return sendError(res, 400, 'Authentication or valid X-Guest-Session-Id header is required');
  }
  const { productId, productVariantId, quantity = 1, selectedColor = '', selectedSize = '' } = req.body;

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
    return sendError(res, 400, 'Quantity must be an integer between 1 and 99');
  }

  const targetId = productId || productVariantId;
  const product = await Product.findById(targetId);
  if (!product) return sendError(res, 404, 'Product not found');

  const normColor = String(selectedColor || '').trim();
  const normSize = String(selectedSize || '').trim();
  const availableStock = resolveAvailableStock(product, normColor, normSize);
  if (availableStock <= 0) {
    return sendError(res, 400, `${product.title} is currently out of stock`);
  }

  let cart = await findOrCreateCart(owner.userId, owner.guestSessionId);
  if (!cart) {
    cart = await Cart.create({
      user: owner.userId || undefined,
      guestSessionId: owner.guestSessionId || undefined,
      items: [],
    });
  }

  const existingIndex = cart.items.findIndex((item) => {
    const itemProdId = item.product?._id?.toString() || item.product?.toString();
    return (
      itemProdId === targetId.toString() &&
      String(item.selectedColor || '').trim() === normColor &&
      String(item.selectedSize || '').trim() === normSize
    );
  });

  const existingQty = existingIndex > -1 ? cart.items[existingIndex].quantity : 0;
  const desiredQty = existingQty + qty;
  if (desiredQty > availableStock) {
    return sendError(
      res,
      400,
      `Only ${availableStock} unit(s) available in stock for ${product.title}`
    );
  }

  if (existingIndex > -1) {
    cart.items[existingIndex].quantity = Math.min(99, desiredQty);
  } else {
    cart.items.push({
      product: targetId,
      quantity: Math.min(99, desiredQty),
      selectedColor: normColor,
      selectedSize: normSize,
      price: product.price,
      imageLight: product.imageLight,
    });
  }

  await cart.save();
  const reloaded = await findOrCreateCart(owner.userId, owner.guestSessionId);
  return sendResponse(res, 200, 'Item added to cart successfully', formatCartResponse(reloaded));
});

// @desc    Update cart item quantity
// @route   PUT /api/v1/cart/items/:id (and PUT /api/v1/cart/update)
export const updateCartItem = asyncHandler(async (req, res) => {
  const owner = resolveCartOwner(req);
  if (!owner) {
    return sendError(res, 400, 'Authentication or valid X-Guest-Session-Id header is required');
  }
  const itemId = req.params.id || req.body.itemId;
  const quantity = Number(req.body.quantity);

  if (!Number.isFinite(quantity)) {
    return sendError(res, 400, 'Valid quantity is required');
  }

  const cart = await findOrCreateCart(owner.userId, owner.guestSessionId);
  if (!cart) return sendError(res, 404, 'Cart not found');

  if (quantity <= 0) {
    cart.items = cart.items.filter((item) => item._id.toString() !== itemId);
  } else {
    const item = cart.items.find((entry) => entry._id.toString() === itemId);
    if (!item) {
      return sendError(res, 404, 'Cart item not found');
    }
    const availableStock = resolveAvailableStock(
      item.product,
      item.selectedColor,
      item.selectedSize
    );
    const targetQty = Math.min(99, Math.floor(quantity));
    if (targetQty > availableStock) {
      return sendError(
        res,
        400,
        `Only ${availableStock} unit(s) available in stock`
      );
    }
    item.quantity = targetQty;
  }

  await cart.save();
  const reloaded = await findOrCreateCart(owner.userId, owner.guestSessionId);
  return sendResponse(res, 200, 'Cart updated successfully', formatCartResponse(reloaded));
});

// @desc    Remove item from cart
// @route   DELETE /api/v1/cart/items/:id (and DELETE /api/v1/cart/remove/:itemId)
export const removeCartItem = asyncHandler(async (req, res) => {
  const owner = resolveCartOwner(req);
  if (!owner) {
    return sendError(res, 400, 'Authentication or valid X-Guest-Session-Id header is required');
  }
  const itemId = req.params.id || req.params.itemId;

  const cart = await findOrCreateCart(owner.userId, owner.guestSessionId);
  if (!cart) return sendError(res, 404, 'Cart not found');

  cart.items = cart.items.filter((item) => item._id.toString() !== itemId);
  await cart.save();

  const reloaded = await findOrCreateCart(owner.userId, owner.guestSessionId);
  return sendResponse(res, 200, 'Item removed from cart', formatCartResponse(reloaded));
});

// @desc    Apply coupon to cart
// @route   POST /api/v1/cart/apply-coupon
export const applyCoupon = asyncHandler(async (req, res) => {
  const owner = resolveCartOwner(req);
  if (!owner) {
    return sendError(res, 400, 'Authentication or valid X-Guest-Session-Id header is required');
  }
  const { code } = req.body;

  if (!code || typeof code !== 'string') return sendError(res, 400, 'Coupon code is required');

  const coupon = await Coupon.findOne({ code: code.trim().toUpperCase(), isActive: true });
  if (!coupon) return sendError(res, 400, 'Invalid or expired coupon code');

  if (coupon.expiresAt && new Date() > new Date(coupon.expiresAt)) {
    return sendError(res, 400, 'This coupon code has expired');
  }

  const cart = await findOrCreateCart(owner.userId, owner.guestSessionId);
  if (!cart || cart.items.length === 0) return sendError(res, 400, 'Cart is empty');

  const subtotal = cart.items.reduce(
    (acc, item) => acc + (item.product?.price || item.price || 0) * item.quantity,
    0
  );
  if (coupon.minOrderAmount && subtotal < coupon.minOrderAmount) {
    return sendError(res, 400, `Minimum cart value of ₹${coupon.minOrderAmount} required for this coupon`);
  }

  let discount = Math.round((subtotal * coupon.discountPercent) / 100);
  if (coupon.maxDiscountAmount && discount > coupon.maxDiscountAmount) {
    discount = coupon.maxDiscountAmount;
  }

  cart.discountAmount = discount;
  cart.couponCode = coupon.code;
  await cart.save();

  const reloaded = await findOrCreateCart(owner.userId, owner.guestSessionId);
  return sendResponse(res, 200, `Coupon '${coupon.code}' applied! You saved ₹${discount}`, formatCartResponse(reloaded));
});

// @desc    Clear cart
// @route   DELETE /api/v1/cart
export const clearCart = asyncHandler(async (req, res) => {
  const owner = resolveCartOwner(req);
  if (!owner) {
    return sendError(res, 400, 'Authentication or valid X-Guest-Session-Id header is required');
  }

  const cart = await findOrCreateCart(owner.userId, owner.guestSessionId);
  if (cart) {
    cart.items = [];
    cart.discountAmount = 0;
    cart.couponCode = null;
    await cart.save();
  }

  return sendResponse(res, 200, 'Cart cleared', { items: [] });
});
