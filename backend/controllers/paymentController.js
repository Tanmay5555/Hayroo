import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import {
  createRazorpayOrderService,
  fetchRazorpayPaymentService,
  getPublicRazorpayKey,
  verifyRazorpaySignatureService,
  verifyRazorpayWebhookSignatureService,
} from '../services/razorpayService.js';
import { settleOnlineOrderPayment } from '../services/escrowService.js';
import Order from '../models/Order.js';

const findOrderByAnyId = async (orderId) => {
  const idQuery = String(orderId).match(/^[0-9a-fA-F]{24}$/)
    ? { $or: [{ _id: orderId }, { orderId: String(orderId).toUpperCase() }] }
    : { orderId: String(orderId).toUpperCase() };
  return Order.findOne(idQuery);
};

// @desc    Create or refresh Razorpay gateway order strictly from server order grandTotal
// @route   POST /api/v1/payments/razorpay/create-order
export const createPaymentOrder = asyncHandler(async (req, res) => {
  const { orderId } = req.body;
  if (!orderId) {
    return sendError(res, 400, 'orderId is required to initiate payment');
  }

  const order = await findOrderByAnyId(orderId);
  if (!order) {
    return sendError(res, 404, 'Order not found');
  }

  if (order.user.toString() !== req.user._id.toString() && (req.user.role || '').toUpperCase() !== 'ADMIN') {
    return sendError(res, 403, 'Access denied for this order');
  }

  if (order.paymentStatus === 'Paid') {
    return sendError(res, 400, 'Order is already paid');
  }

  if (order.orderStatus === 'Cancelled') {
    return sendError(res, 400, 'Cannot pay for a cancelled or expired order');
  }

  const razorpayOrder = await createRazorpayOrderService(order.grandTotal, 'INR', order.orderId);
  order.razorpayOrderId = razorpayOrder.id;
  order.paymentStatus = 'Pending';
  order.paymentExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
  await order.save();

  return sendResponse(res, 200, 'Razorpay order created', {
    orderId: razorpayOrder.id,
    amount: razorpayOrder.amount,
    currency: razorpayOrder.currency,
    key: getPublicRazorpayKey(),
    appOrderId: order._id,
    orderNumber: order.orderId,
  });
});

// @desc    Verify Razorpay Payment Signature & Gateway Capture
// @route   POST /api/v1/payments/razorpay/verify
export const verifyPayment = asyncHandler(async (req, res) => {
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature, orderId } = req.body;

  if (!orderId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return sendError(res, 400, 'orderId, razorpayOrderId, razorpayPaymentId, and razorpaySignature are required');
  }

  const order = await findOrderByAnyId(orderId);
  if (!order) {
    return sendError(res, 404, 'Order not found');
  }

  if (order.user.toString() !== req.user._id.toString() && (req.user.role || '').toUpperCase() !== 'ADMIN') {
    return sendError(res, 403, 'Access denied for this order');
  }

  if (order.orderStatus === 'Cancelled') {
    return sendError(res, 400, 'Order has expired or been cancelled');
  }

  const isValidSig = verifyRazorpaySignatureService(razorpayOrderId, razorpayPaymentId, razorpaySignature);
  if (!isValidSig) {
    return sendError(res, 400, 'Payment signature verification failed');
  }

  const gatewayPayment = await fetchRazorpayPaymentService(razorpayPaymentId, order);
  if (!gatewayPayment || !['captured', 'authorized'].includes(gatewayPayment.status)) {
    return sendError(res, 400, 'Payment was not captured by Razorpay');
  }

  try {
    const result = await settleOnlineOrderPayment({
      order,
      razorpayOrderId,
      razorpayPaymentId,
      paidAmountPaise: Number(gatewayPayment.amount),
      source: 'verify-endpoint',
    });

    return sendResponse(res, 200, 'Payment verified successfully', {
      verified: true,
      alreadyPaid: result.alreadyPaid,
      paymentId: razorpayPaymentId,
      order: result.order,
    });
  } catch (err) {
    return sendError(res, err.statusCode || 400, err.message);
  }
});

// @desc    Razorpay Asynchronous Webhook (payment.captured, order.paid, payment.failed)
// @route   POST /api/v1/payments/razorpay/webhook
export const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  const rawBody = req.rawBody || JSON.stringify(req.body || {});

  if (!verifyRazorpayWebhookSignatureService(rawBody, signature)) {
    return sendError(res, 400, 'Invalid Razorpay webhook signature');
  }

  const event = req.body?.event;
  const paymentEntity = req.body?.payload?.payment?.entity;
  const orderEntity = req.body?.payload?.order?.entity;

  const rzpOrderId = paymentEntity?.order_id || orderEntity?.id;
  const rzpPaymentId = paymentEntity?.id;

  if (!rzpOrderId) {
    return sendResponse(res, 200, 'Webhook ignored (no razorpay order id)', { handled: false });
  }

  const order = await Order.findOne({ razorpayOrderId: rzpOrderId });
  if (!order) {
    return sendResponse(res, 200, 'Webhook acknowledged (order not found locally)', { handled: false });
  }

  if (event === 'payment.captured' || event === 'order.paid') {
    if (!rzpPaymentId) {
      return sendError(res, 400, 'Missing payment id in captured webhook');
    }

    try {
      const result = await settleOnlineOrderPayment({
        order,
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        paidAmountPaise: Number(paymentEntity?.amount ?? orderEntity?.amount_paid),
        source: `webhook:${event}`,
      });

      return sendResponse(res, 200, 'Webhook payment captured processed', {
        handled: true,
        alreadyPaid: result.alreadyPaid,
      });
    } catch (err) {
      return sendError(res, err.statusCode || 400, err.message);
    }
  }

  if (event === 'payment.failed') {
    await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $in: ['Pending', 'Failed'] } },
      {
        $set: { paymentStatus: 'Failed' },
        $push: {
          trackingHistory: {
            status: 'Payment Failed',
            location: 'Payment Gateway',
            timestamp: new Date(),
            note: paymentEntity?.error_description || 'Payment attempt failed via webhook.',
          },
        },
      }
    );
    return sendResponse(res, 200, 'Webhook payment failed recorded', { handled: true });
  }

  return sendResponse(res, 200, 'Webhook event acknowledged', { handled: false, event });
});
