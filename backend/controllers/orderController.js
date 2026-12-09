import crypto from 'crypto';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import Cart from '../models/Cart.js';
import Coupon from '../models/Coupon.js';
import SellerProfile from '../models/SellerProfile.js';
import SellerKYC from '../models/SellerKYC.js';
import User from '../models/User.js';
import {
  buildInvoicePayload,
  buildGstInvoicePdfBuffer,
} from '../utils/gstInvoicePdf.js';
import {
  sendOrderCancelledOrReturnEmail,
  sendOrderConfirmationEmail,
} from '../services/notificationService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import {
  createRazorpayOrderService,
  getPublicRazorpayKey,
  refundRazorpayPaymentService,
} from '../services/razorpayService.js';
import {
  creditOrderEscrowIdempotently,
  debitOrderEscrowIdempotently,
} from '../services/escrowService.js';
import { runInTransaction } from '../utils/dbTransaction.js';
import {
  decrementProductStock,
  resolveVariantSkuForEntry,
  restoreProductStock,
} from '../utils/stockHelper.js';
import { computeShippingFee } from '../config/commerceConstants.js';

const generateOrderNumber = () => {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomHex = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `APX-${dateStr}-${randomHex}`;
};

const computeVerifiedCouponDiscount = async (couponCode, subtotal) => {
  if (!couponCode || typeof couponCode !== 'string' || subtotal <= 0) {
    return 0;
  }
  const coupon = await Coupon.findOne({ code: couponCode.trim().toUpperCase(), isActive: true });
  if (!coupon) return 0;
  if (coupon.expiresAt && new Date() > new Date(coupon.expiresAt)) return 0;
  if (coupon.minOrderAmount && subtotal < coupon.minOrderAmount) return 0;

  let discount = (subtotal * coupon.discountPercent) / 100;
  if (coupon.maxDiscountAmount && discount > coupon.maxDiscountAmount) {
    discount = coupon.maxDiscountAmount;
  }
  return Math.round(discount);
};

// @desc    Calculate checkout summary with split sub-orders and tax breakdown
// @route   POST /api/v1/orders/checkout-summary
export const checkoutSummary = asyncHandler(async (req, res) => {
  const { shippingAddress, items, couponCode } = req.body;
  const buyerState = shippingAddress?.state || 'Karnataka';

  let rawItems = items;
  let cartCouponCode = couponCode;

  if (!rawItems || rawItems.length === 0) {
    const cart = await Cart.findOne({ user: req.user._id }).populate({
      path: 'items.product',
      populate: { path: 'sellerId' },
    });
    if (!cart || cart.items.length === 0) {
      return sendError(res, 400, 'Cannot generate checkout summary for empty cart');
    }
    rawItems = cart.items;
    if (!cartCouponCode && cart.couponCode) {
      cartCouponCode = cart.couponCode;
    }
  }

  const sellerPartitions = {};
  let masterSubtotal = 0;
  let masterShipping = 0;

  for (const entry of rawItems) {
    const productId = entry.product?._id || entry.product || entry.productId || entry.id;
    const quantity = Number(entry.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      return sendError(res, 400, 'Item quantity must be an integer between 1 and 99');
    }

    const product = await Product.findById(productId).populate('sellerId');
    if (!product) continue;

    const seller = product.sellerId || {
      _id: 'default_seller',
      businessName: 'Apex Direct Retail',
      commissionPercent: 10.0,
      businessAddress: { state: 'Karnataka' },
    };
    const sellerId = seller._id.toString();

    if (!sellerPartitions[sellerId]) {
      sellerPartitions[sellerId] = {
        sellerId: seller._id,
        sellerBusinessName: seller.businessName || 'Apex Direct',
        sellerState: seller.businessAddress?.state || 'Karnataka',
        commissionPercent: seller.commissionPercent || 10.0,
        subtotal: 0,
        shippingFee: 0,
        items: [],
      };
    }

    // Always use authoritative database product price
    const itemPrice = product.price;
    const lineTotal = itemPrice * quantity;
    masterSubtotal += lineTotal;
    sellerPartitions[sellerId].subtotal += lineTotal;

    sellerPartitions[sellerId].items.push({
      product: product._id,
      title: product.title,
      price: itemPrice,
      quantity,
      attributes: entry.attributes || {},
      imageLight: product.imageLight,
    });
  }

  const subOrdersPreview = Object.values(sellerPartitions).map((part, index) => {
    const isIntrastate = part.sellerState.toLowerCase() === buyerState.toLowerCase();
    const taxType = isIntrastate ? 'CGST_SGST' : 'IGST';
    const taxAmount = Number(((part.subtotal * 0.18) / 1.18).toFixed(2));
    const commissionAmount = Number(((part.subtotal * part.commissionPercent) / 100).toFixed(2));
    const tcsAmount = Number((part.subtotal * 0.01).toFixed(2));
    const sellerNetPayout = Number((part.subtotal - commissionAmount - tcsAmount).toFixed(2));
    const shippingFee = computeShippingFee(part.subtotal);
    masterShipping += shippingFee;

    return {
      subOrderNumber: `PREVIEW-S${index + 1}`,
      sellerId: part.sellerId,
      sellerBusinessName: part.sellerBusinessName,
      itemsCount: part.items.length,
      subtotal: part.subtotal,
      shippingFee,
      taxType,
      taxAmount,
      commissionAmount,
      tcsAmount,
      sellerNetPayout,
      escrowHoldingDays: 7,
      estimatedDelivery: '3-5 Business Days',
    };
  });

  const discountAmount = await computeVerifiedCouponDiscount(cartCouponCode, masterSubtotal);
  const grandTotal = Math.max(0, masterSubtotal + masterShipping - discountAmount);

  return sendResponse(res, 200, 'Checkout summary calculated successfully', {
    buyerState,
    masterSubtotal,
    masterShipping,
    discountAmount,
    grandTotal,
    subOrdersPreview,
  });
});

// @desc    Create Razorpay payment intent
// @route   POST /api/v1/orders/create-payment-intent
export const createPaymentIntent = asyncHandler(async (req, res) => {
  const { amount, currency = 'INR' } = req.body;
  const numericAmount = Number(amount || 1000);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return sendError(res, 400, 'Invalid payment amount');
  }

  const targetAmount = Math.round(numericAmount * 100);
  const gatewayOrderId = `order_rzp_${Date.now()}_${crypto.randomInt(1000, 9999)}`;

  return sendResponse(res, 201, 'Payment intent created', {
    gatewayOrderId,
    amount: targetAmount,
    currency,
    razorpayKey: process.env.RAZORPAY_KEY_ID || (process.env.NODE_ENV !== 'production' ? 'rzp_test_ApexBazaarDemoKey' : ''),
  });
});

// @desc    Confirm payment and create Master + Sub-Orders
// @route   POST /api/v1/orders/confirm (and POST /api/v1/orders)
export const confirmOrder = asyncHandler(async (req, res) => {
  const {
    items,
    shippingAddress,
    paymentMethod = 'COD',
    couponCode,
  } = req.body;

  const rawIdempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
  const idempotencyKey =
    typeof rawIdempotencyKey === 'string' && rawIdempotencyKey.trim()
      ? rawIdempotencyKey.trim().slice(0, 128)
      : null;

  if (!['COD', 'Razorpay'].includes(paymentMethod)) {
    return sendError(
      res,
      400,
      'Unsupported payment method. Please select COD or Razorpay.'
    );
  }

  if (idempotencyKey) {
    const existingOrder = await Order.findOne({ user: req.user._id, idempotencyKey });
    if (existingOrder) {
      const payload = existingOrder.toObject();
      if (existingOrder.paymentMethod === 'Razorpay' && existingOrder.paymentStatus !== 'Paid') {
        payload.razorpayKey = getPublicRazorpayKey();
      }
      return sendResponse(res, 200, 'Order retrieved via idempotency key', payload);
    }
  }

  let orderItems = items;
  let activeCouponCode = couponCode;

  if (!orderItems || orderItems.length === 0) {
    const cart = await Cart.findOne({ user: req.user._id }).populate({
      path: 'items.product',
      populate: { path: 'sellerId' },
    });
    if (cart && cart.items.length > 0) {
      orderItems = cart.items;
      if (!activeCouponCode && cart.couponCode) {
        activeCouponCode = cart.couponCode;
      }
    }
  }

  if (!orderItems || orderItems.length === 0) {
    return sendError(res, 400, 'Cannot place order with empty items');
  }

  const explicitPostal = shippingAddress?.postalCode || shippingAddress?.pincode;
  if (explicitPostal !== undefined && !/^[1-9][0-9]{5}$/.test(String(explicitPostal).trim())) {
    return sendError(res, 400, 'Please provide a valid 6-digit Indian postal pincode');
  }

  const defaultAddress =
    (req.user.addresses || []).find((addr) => addr.isDefault) || req.user.addresses?.[0];
  const resolvedLine1 = String(
    shippingAddress?.addressLine1 || shippingAddress?.street || defaultAddress?.addressLine1 || 'Main Street'
  ).trim();
  const resolvedPostal = String(
    explicitPostal || defaultAddress?.postalCode || '560001'
  ).trim();

  const finalAddress = {
    fullName: shippingAddress?.fullName || defaultAddress?.fullName || req.user.fullName || 'Shopper',
    phone: shippingAddress?.phone || shippingAddress?.phoneNumber || defaultAddress?.phoneNumber || req.user.phoneNumber || '+919876543210',
    street: resolvedLine1,
    addressLine1: resolvedLine1,
    city: shippingAddress?.city || defaultAddress?.city || 'Bangalore',
    state: shippingAddress?.state || defaultAddress?.state || 'Karnataka',
    pincode: resolvedPostal,
    postalCode: resolvedPostal,
    country: shippingAddress?.country || 'India',
  };

  const masterOrderNumber = generateOrderNumber();
  const isProd = process.env.NODE_ENV === 'production';
  const isOnlinePayment = paymentMethod === 'Razorpay';
  const decrementedStock = [];

  try {
    const txOutcome = await runInTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};
      const sellerGroups = {};
      let masterSubtotal = 0;
      let masterShipping = 0;
      const flattenedItems = [];

      for (const entry of orderItems) {
        const productId = entry.product?._id || entry.product || entry.productId || entry.id;
        const quantity = Number(entry.quantity ?? 1);

        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
          const err = new Error('Invalid item quantity. Must be an integer between 1 and 99.');
          err.statusCode = 400;
          throw err;
        }

        const initialMeta = await Product.findById(productId).select('title stock variants');
        if (!initialMeta) {
          const err = new Error('One or more products in your order could not be found');
          err.statusCode = 404;
          throw err;
        }

        const variantSku = resolveVariantSkuForEntry(initialMeta, entry);

        // Atomic Stock Check & Decrement (master + matching variant) to prevent overselling under concurrency
        const product = await decrementProductStock({
          productId,
          variantSku,
          quantity,
          session,
        });

        if (!product) {
          const existing = await Product.findById(productId).select('title stock variants');
          if (!existing) {
            const err = new Error('One or more products in your order could not be found');
            err.statusCode = 404;
            throw err;
          }
          const matchedVar = variantSku ? existing.variants?.find((v) => v.sku === variantSku) : null;
          const avail = matchedVar ? matchedVar.stock : existing.stock;
          const err = new Error(`Insufficient stock for "${existing.title}" (${avail} available)`);
          err.statusCode = 400;
          throw err;
        }

        if (!session) {
          decrementedStock.push({ productId: product._id, variantSku, quantity });
        }

        const seller = product.sellerId || {
          _id: null,
          businessName: 'Apex Direct Retail',
          commissionPercent: 10.0,
          businessAddress: { state: 'Karnataka' },
        };
        const sellerId = seller._id ? seller._id.toString() : 'apex_direct';

        if (!sellerGroups[sellerId]) {
          sellerGroups[sellerId] = {
            sellerId: seller._id,
            sellerBusinessName: seller.businessName || 'Apex Direct Retail',
            sellerState: seller.businessAddress?.state || 'Karnataka',
            commissionPercent: seller.commissionPercent || 10.0,
            subtotal: 0,
            shippingFee: 0,
            items: [],
          };
        }

        const itemPrice = product.price;
        const lineTotal = itemPrice * quantity;
        masterSubtotal += lineTotal;
        sellerGroups[sellerId].subtotal += lineTotal;

        const orderItemObj = {
          product: product._id,
          variantSku: variantSku || '',
          title: product.title,
          price: itemPrice,
          quantity,
          attributes: entry.attributes || {},
          imageLight: product.imageLight,
        };
        sellerGroups[sellerId].items.push(orderItemObj);
        flattenedItems.push(orderItemObj);
      }

      const escrowReleaseDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const subOrders = Object.values(sellerGroups).map((part, index) => {
        const isIntrastate = (part.sellerState || '').toLowerCase() === finalAddress.state.toLowerCase();
        const taxType = isIntrastate ? 'CGST_SGST' : 'IGST';
        const taxAmount = Number(((part.subtotal * 0.18) / 1.18).toFixed(2));
        const commissionAmount = Number(((part.subtotal * part.commissionPercent) / 100).toFixed(2));
        const sellerNetPayout = Number((part.subtotal - commissionAmount).toFixed(2));
        const shippingFee = computeShippingFee(part.subtotal);
        masterShipping += shippingFee;

        const subOrderNum = `${masterOrderNumber}-S${index + 1}`;
        const deliveryOtp = isProd ? crypto.randomInt(1000, 9999).toString() : '4912';

        return {
          subOrderNumber: subOrderNum,
          sellerId: part.sellerId,
          sellerBusinessName: part.sellerBusinessName,
          items: part.items,
          subtotal: part.subtotal,
          shippingFee,
          taxAmount,
          taxType,
          commissionPercent: part.commissionPercent,
          commissionAmount,
          sellerNetPayout,
          status: isOnlinePayment ? 'PENDING_CONFIRMATION' : 'CONFIRMED',
          escrowStatus: 'HELD',
          escrowCredited: false,
          escrowReleaseDate,
          shipment: {
            carrierName: 'Delhivery Express',
            trackingNumber: `DEL-${Date.now().toString().slice(-6)}${index}`,
            shippingLabelUrl: `https://cdn.apexbazaar.com/labels/${subOrderNum}.pdf`,
            deliveryOtp,
          },
        };
      });

      const discountAmount = await computeVerifiedCouponDiscount(activeCouponCode, masterSubtotal);
      const grandTotal = Math.max(0, masterSubtotal + masterShipping - discountAmount);

      let rzpOrder = null;
      if (isOnlinePayment) {
        rzpOrder = await createRazorpayOrderService(grandTotal, 'INR', masterOrderNumber);
      }

      const orderPayload = {
        orderId: masterOrderNumber,
        user: req.user._id,
        shippingAddress: finalAddress,
        subOrders,
        items: flattenedItems,
        paymentMethod,
        paymentStatus: 'Pending',
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(rzpOrder?.id ? { razorpayOrderId: rzpOrder.id } : {}),
        ...(isOnlinePayment ? { paymentExpiresAt: new Date(Date.now() + 30 * 60 * 1000) } : {}),
        subtotal: masterSubtotal,
        discountAmount,
        shippingFee: masterShipping,
        taxAmount: Number(((masterSubtotal * 0.18) / 1.18).toFixed(2)),
        grandTotal,
        orderStatus: isOnlinePayment ? 'Order Placed' : 'Processing',
        trackingHistory: [
          {
            status: isOnlinePayment ? 'Awaiting Payment' : 'Order Confirmed',
            location: 'Bangalore Hub',
            timestamp: new Date(),
            note: isOnlinePayment
              ? `Order initialized for Razorpay checkout. Decomposed into ${subOrders.length} vendor sub-orders.`
              : `COD order confirmed. Decomposed into ${subOrders.length} vendor sub-orders.`,
          },
        ],
      };

      const createdOrder = session
        ? (await Order.create([orderPayload], { session }))[0]
        : await Order.create(orderPayload);

      if (!isOnlinePayment) {
        await creditOrderEscrowIdempotently(createdOrder, session);
      }

      await Cart.findOneAndUpdate(
        { user: req.user._id },
        { items: [], discountAmount: 0, couponCode: null },
        sessionOpt
      );

      return { createdOrder, rzpOrder };
    });

    const { createdOrder, rzpOrder } = txOutcome.result;
    const responsePayload = createdOrder.toObject();
    if (rzpOrder) {
      responsePayload.razorpayOrder = rzpOrder;
      responsePayload.razorpayKey = getPublicRazorpayKey();
    }

    if (!isOnlinePayment && req.user?.email) {
      await sendOrderConfirmationEmail({
        to: req.user.email,
        fullName: req.user.fullName,
        order: createdOrder,
      }).catch(() => {});
    }

    return sendResponse(
      res,
      201,
      isOnlinePayment ? 'Pending order initialized for payment' : 'Order placed successfully',
      responsePayload
    );
  } catch (err) {
    // Compensating rollback for standalone MongoDB when transaction wasn't available
    for (const dec of decrementedStock) {
      await restoreProductStock(dec).catch(() => {});
    }

    // Handle concurrent duplicate-key race on Idempotency-Key
    if (err?.code === 11000 && idempotencyKey) {
      const winner = await Order.findOne({ user: req.user._id, idempotencyKey });
      if (winner) {
        const payload = winner.toObject();
        if (winner.paymentMethod === 'Razorpay' && winner.paymentStatus !== 'Paid') {
          payload.razorpayKey = getPublicRazorpayKey();
        }
        return sendResponse(res, 200, 'Order retrieved via idempotency key', payload);
      }
    }

    const errStatus = err.statusCode || 500;
    const safeMsg =
      errStatus >= 500 && process.env.NODE_ENV === 'production'
        ? 'Unable to place order right now'
        : err.message || 'Unable to place order';
    return sendError(res, errStatus, safeMsg);
  }
});

// @desc    Get logged in user orders
// @route   GET /api/v1/orders
export const getUserOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 });
  return sendResponse(res, 200, 'Orders retrieved successfully', orders);
});

// @desc    Get single order by orderId
// @route   GET /api/v1/orders/:orderId
export const getOrderById = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const query = orderId.match(/^[0-9a-fA-F]{24}$/)
    ? { $or: [{ orderId }, { _id: orderId }] }
    : { orderId };

  const order = await Order.findOne(query);
  if (!order) return sendError(res, 404, 'Order not found');

  if (order.user.toString() !== req.user._id.toString() && (req.user.role || '').toUpperCase() !== 'ADMIN') {
    return sendError(res, 403, 'Access denied: You do not have permission to view this order');
  }

  return sendResponse(res, 200, 'Order details retrieved', order);
});

// @desc    Generate GST Tax Invoice (JSON or PDF binary)
// @route   GET /api/v1/orders/:orderId/invoice
export const getOrderInvoice = asyncHandler(async (req, res) => {
  const { orderId } = req.params;
  const query = orderId.match(/^[0-9a-fA-F]{24}$/)
    ? { $or: [{ orderId }, { _id: orderId }] }
    : { orderId };

  const order = await Order.findOne(query);
  if (!order) return sendError(res, 404, 'Order not found');

  if (
    order.user.toString() !== req.user._id.toString() &&
    (req.user.role || '').toUpperCase() !== 'ADMIN'
  ) {
    return sendError(res, 403, 'Access denied: You do not have permission to access this invoice');
  }

  const sellerIds = (order.subOrders || [])
    .map((so) => so.sellerId)
    .filter(Boolean);
  const productIds = (order.items || [])
    .map((item) => item.product)
    .filter(Boolean);

  const [kycRecords, products] = await Promise.all([
    sellerIds.length > 0
      ? SellerKYC.find({ sellerProfileId: { $in: sellerIds } }).select(
          'sellerProfileId gstinNumber businessAddress'
        )
      : [],
    productIds.length > 0
      ? Product.find({ _id: { $in: productIds } }).select('_id hsnCode')
      : [],
  ]);

  const sellerKycMap = new Map(
    kycRecords.map((k) => [k.sellerProfileId.toString(), k])
  );
  const productHsnMap = new Map(
    products.map((p) => [p._id.toString(), p.hsnCode || '85183000'])
  );

  const invoicePayload = buildInvoicePayload({ order, sellerKycMap, productHsnMap });

  if (req.query.format === 'json') {
    return sendResponse(res, 200, 'GST invoice metadata retrieved', invoicePayload);
  }

  const pdfBuffer = buildGstInvoicePdfBuffer(invoicePayload);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="Hayroo-Invoice-${order.orderId}.pdf"`
  );
  res.setHeader('Content-Length', pdfBuffer.length);
  return res.status(200).send(pdfBuffer);
});

// @desc    Cancel an order or sub-order
// @route   POST /api/v1/orders/:id/cancel
export const cancelOrder = asyncHandler(async (req, res) => {
  const existing = await Order.findById(req.params.id);
  if (!existing) return sendError(res, 404, 'Order not found');

  if (existing.user.toString() !== req.user._id.toString() && (req.user.role || '').toUpperCase() !== 'ADMIN') {
    return sendError(res, 403, 'Access denied: You do not have permission to cancel this order');
  }

  if (existing.orderStatus === 'Delivered' || existing.orderStatus === 'Cancelled') {
    return sendError(res, 400, `Cannot cancel an order that is already ${existing.orderStatus}`);
  }

  const nextPaymentStatus = existing.paymentStatus === 'Paid' ? 'Refunded' : 'Failed';

  let cancelledOrder;
  try {
    const txResult = await runInTransaction(async (session) => {
      const sessionOpt = session ? { session } : {};

      const updatedOrder = await Order.findOneAndUpdate(
        {
          _id: existing._id,
          orderStatus: { $nin: ['Delivered', 'Cancelled'] },
        },
        {
          $set: {
            orderStatus: 'Cancelled',
            paymentStatus: nextPaymentStatus,
            'subOrders.$[].status': 'CANCELLED',
          },
          $push: {
            trackingHistory: {
              status: 'Cancelled',
              location: 'System',
              timestamp: new Date(),
              note: 'Order cancelled and inventory/escrow reversed.',
            },
          },
        },
        { returnDocument: 'after', ...sessionOpt }
      );

      if (!updatedOrder) {
        const err = new Error('Order cannot be cancelled or was already cancelled');
        err.statusCode = 400;
        throw err;
      }

      for (const item of updatedOrder.items || []) {
        await restoreProductStock({
          productId: item.product,
          variantSku: item.variantSku || null,
          quantity: item.quantity,
          session,
        });
      }

      await debitOrderEscrowIdempotently(updatedOrder, session);
      return updatedOrder;
    });
    cancelledOrder = txResult.result;
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message);
  }

  if (existing.paymentStatus === 'Paid' && existing.paymentMethod === 'Razorpay' && existing.razorpayPaymentId) {
    await refundRazorpayPaymentService(existing.razorpayPaymentId, existing.grandTotal).catch((err) => {
      console.error('Razorpay cancel refund error:', err.message);
    });
  }

  try {
    const buyer = await User.findById(existing.user).select('email fullName');
    if (buyer?.email) {
      await sendOrderCancelledOrReturnEmail({
        to: buyer.email,
        fullName: buyer.fullName,
        orderId: cancelledOrder.orderId,
        type: 'ORDER_CANCELLED',
        reason: 'Order cancelled and refund/inventory reversal processed.',
      });
    }
  } catch {
    // Email failures never fail order cancellation
  }

  return sendResponse(res, 200, 'Order cancelled and refund initiated', cancelledOrder);
});
