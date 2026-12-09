import ReturnRequest from '../models/ReturnRequest.js';
import Order from '../models/Order.js';
import SellerProfile from '../models/SellerProfile.js';
import User from '../models/User.js';
import { sendOrderCancelledOrReturnEmail } from '../services/notificationService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import { restoreProductStock } from '../utils/stockHelper.js';
import { debitSellerEscrowAmount } from '../services/escrowService.js';
import { refundRazorpayPaymentService } from '../services/razorpayService.js';
import { runInTransaction } from '../utils/dbTransaction.js';

// @desc    Initiate an item return
// @route   POST /api/v1/returns
export const createReturnRequest = asyncHandler(async (req, res) => {
  const { orderId, subOrderNumber, productId, reason, customerNotes, proofImageUrls } = req.body;

  if (!orderId || !subOrderNumber || !productId || !reason) {
    return sendError(res, 400, 'Order ID, Sub-Order Number, Product ID, and Reason are required');
  }

  const order = await Order.findOne({ orderId });
  if (!order) return sendError(res, 404, 'Master order not found');

  if (order.user.toString() !== req.user._id.toString() && (req.user.role || '').toUpperCase() !== 'ADMIN') {
    return sendError(res, 403, 'Access denied: You can only request returns for your own orders');
  }

  const subOrder = order.subOrders.find((so) => so.subOrderNumber === subOrderNumber);
  if (!subOrder) return sendError(res, 404, 'Sub-order not found');

  const item = subOrder.items.find((i) => i.product.toString() === productId);
  if (!item) return sendError(res, 404, 'Product not found in this sub-order');

  const existingActive = await ReturnRequest.findOne({
    orderId,
    subOrderNumber,
    productId,
    status: { $ne: 'REJECTED' },
  });
  if (existingActive) {
    return sendError(res, 409, 'A return request already exists for this item');
  }

  const qty = Number(item.quantity || 1);
  const refundAmount = item.price * qty;
  const reverseAwb = `REV-DEL-${Date.now().toString().slice(-8)}`;

  const returnReq = await ReturnRequest.create({
    orderId,
    subOrderNumber,
    userId: req.user._id,
    sellerId: subOrder.sellerId,
    productId,
    productTitle: item.title,
    variantSku: item.variantSku || '',
    quantity: qty,
    refundAmount,
    reason,
    customerNotes: customerNotes || '',
    proofImageUrls: proofImageUrls || [],
    reverseAwb,
    status: 'REQUESTED',
  });

  // Suspend escrow payout for this sub-order
  subOrder.escrowStatus = 'DISPUTED';
  await order.save();

  if (req.user?.email) {
    sendOrderCancelledOrReturnEmail({
      to: req.user.email,
      fullName: req.user.fullName,
      orderId,
      type: 'RETURN_INITIATED',
      reason: `Return requested for ${item.title}. Reverse AWB: ${reverseAwb}`,
    }).catch(() => {});
  }

  return sendResponse(res, 201, 'Return request initiated. Reverse pickup scheduled.', returnReq);
});

// @desc    Get customer's returns
// @route   GET /api/v1/returns
export const getMyReturns = asyncHandler(async (req, res) => {
  const returns = await ReturnRequest.find({ userId: req.user._id }).sort({ createdAt: -1 });
  return sendResponse(res, 200, 'Returns retrieved', returns);
});

// @desc    Seller / Admin inspects returned item and approves refund atomically
// @route   POST /api/v1/returns/:id/verify
export const verifyReturnAndRefund = asyncHandler(async (req, res) => {
  const { decision, sellerNotes } = req.body; // "APPROVED" or "REJECTED"
  if (!['APPROVED', 'REJECTED'].includes(decision)) {
    return sendError(res, 400, 'Decision must be APPROVED or REJECTED');
  }

  const existingReq = await ReturnRequest.findById(req.params.id);
  if (!existingReq) return sendError(res, 404, 'Return request not found');

  const isAdmin = (req.user.role || '').toUpperCase() === 'ADMIN';
  if (!isAdmin) {
    const profile = await SellerProfile.findOne({ userId: req.user._id });
    if (!profile || !existingReq.sellerId || existingReq.sellerId.toString() !== profile._id.toString()) {
      return sendError(res, 403, 'Access denied: You do not own this return request');
    }
  }

  if (['VERIFIED_REFUNDED', 'REJECTED'].includes(existingReq.status)) {
    return sendError(res, 400, `Return request has already been processed (${existingReq.status})`);
  }

  if (decision === 'REJECTED') {
    const rejected = await ReturnRequest.findOneAndUpdate(
      { _id: existingReq._id, status: { $nin: ['VERIFIED_REFUNDED', 'REJECTED'] } },
      {
        $set: {
          status: 'REJECTED',
          sellerNotes: sellerNotes || 'Item damaged or missing original accessories.',
        },
      },
      { returnDocument: 'after' }
    );
    if (!rejected) {
      return sendError(res, 400, 'Return request has already been processed');
    }
    return sendResponse(res, 200, 'Return rejected with documented reason', rejected);
  }

  let gatewayRefund = null;
  const masterOrder = await Order.findOne({ orderId: existingReq.orderId });
  if (
    masterOrder &&
    masterOrder.paymentStatus === 'Paid' &&
    masterOrder.paymentMethod === 'Razorpay' &&
    masterOrder.razorpayPaymentId
  ) {
    gatewayRefund = await refundRazorpayPaymentService(
      masterOrder.razorpayPaymentId,
      existingReq.refundAmount
    );
  }

  const txOutcome = await runInTransaction(async (session) => {
    const sessionOpt = session ? { session } : {};
    const approved = await ReturnRequest.findOneAndUpdate(
      { _id: existingReq._id, status: { $nin: ['VERIFIED_REFUNDED', 'REJECTED'] } },
      {
        $set: {
          status: 'VERIFIED_REFUNDED',
          sellerNotes: sellerNotes || 'Item verified in good condition. Refund approved.',
          ...(gatewayRefund?.id ? { razorpayRefundId: gatewayRefund.id } : {}),
        },
      },
      { returnDocument: 'after', ...sessionOpt }
    );

    if (!approved) {
      const err = new Error('Return request has already been processed');
      err.statusCode = 400;
      throw err;
    }

    await restoreProductStock({
      productId: approved.productId,
      variantSku: approved.variantSku || null,
      quantity: approved.quantity || 1,
      session,
    });

    await debitSellerEscrowAmount({
      sellerId: approved.sellerId,
      referenceId: approved.subOrderNumber,
      amount: approved.refundAmount,
      description: `Refund debited for returned item (${approved.quantity || 1}x) in ${approved.subOrderNumber}`,
      session,
    });

    await Order.findOneAndUpdate(
      {
        orderId: approved.orderId,
        'subOrders.subOrderNumber': approved.subOrderNumber,
      },
      {
        $set: {
          'subOrders.$.status': 'RETURNED',
          'subOrders.$.escrowStatus': 'DEBITED_REFUND',
          ...(masterOrder?.paymentStatus === 'Paid'
            ? {
                paymentStatus:
                  approved.refundAmount >= (masterOrder?.grandTotal || 0)
                    ? 'Refunded'
                    : 'Partially Refunded',
              }
            : {}),
        },
      },
      sessionOpt
    );

    return approved;
  });

  const approvedReturn = txOutcome.result;
  try {
    const buyer = await User.findById(approvedReturn.userId).select('email fullName');
    if (buyer?.email) {
      await sendOrderCancelledOrReturnEmail({
        to: buyer.email,
        fullName: buyer.fullName,
        orderId: approvedReturn.orderId,
        type: 'RETURN_REFUNDED',
        reason: `Return verified and refund of ₹${approvedReturn.refundAmount} initiated.`,
      });
    }
  } catch {
    // Non-blocking notification
  }

  return sendResponse(res, 200, 'Return approved and customer refund processed', approvedReturn);
});
