import Order from '../models/Order.js';
import SellerProfile from '../models/SellerProfile.js';
import SellerLedger from '../models/SellerLedger.js';
import User from '../models/User.js';
import { sendOrderConfirmationEmail } from './notificationService.js';

/**
 * Credits unsettled escrow balances and writes ledger rows idempotently
 * for each sub-order that has not yet been credited.
 */
export const creditOrderEscrowIdempotently = async (order, session = null) => {
  if (!order || !Array.isArray(order.subOrders)) return;

  for (const part of order.subOrders) {
    if (!part.sellerId || part.escrowCredited) continue;

    const claimed = await Order.findOneAndUpdate(
      {
        _id: order._id,
        subOrders: {
          $elemMatch: {
            subOrderNumber: part.subOrderNumber,
            escrowCredited: { $ne: true },
          },
        },
      },
      { $set: { 'subOrders.$.escrowCredited': true } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    );

    if (!claimed) continue;

    const prof = await SellerProfile.findByIdAndUpdate(
      part.sellerId,
      { $inc: { unsettledEscrowBalance: part.sellerNetPayout } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    );

    if (prof) {
      const ledgerDoc = {
        sellerId: part.sellerId,
        referenceType: 'ORDER_CREDIT',
        referenceId: part.subOrderNumber,
        amount: part.sellerNetPayout,
        balanceAfter: prof.unsettledEscrowBalance,
        description: `Escrow hold for sub-order ${part.subOrderNumber} (T+7 release)`,
      };
      if (session) {
        await SellerLedger.create([ledgerDoc], { session });
      } else {
        await SellerLedger.create(ledgerDoc);
      }
    }
  }
};

/**
 * Atomically marks a Razorpay order Paid after amount + reuse validation,
 * then idempotently credits vendor escrow ledgers.
 */
export const settleOnlineOrderPayment = async ({
  order,
  razorpayOrderId,
  razorpayPaymentId,
  paidAmountPaise,
  source = 'gateway',
}) => {
  if (!order) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }

  const expectedPaise = Math.round(Number(order.grandTotal) * 100);
  if (Number.isFinite(paidAmountPaise) && paidAmountPaise !== expectedPaise) {
    const err = new Error(`Payment amount mismatch: expected ${expectedPaise} paise, received ${paidAmountPaise}`);
    err.statusCode = 400;
    throw err;
  }

  if (order.razorpayOrderId && razorpayOrderId && order.razorpayOrderId !== razorpayOrderId) {
    const err = new Error('Razorpay order ID does not match order record');
    err.statusCode = 400;
    throw err;
  }

  const existingWithPayment = await Order.findOne({
    razorpayPaymentId,
    _id: { $ne: order._id },
  }).select('_id orderId');

  if (existingWithPayment) {
    const err = new Error('This Razorpay payment ID has already been applied to another order');
    err.statusCode = 409;
    throw err;
  }

  if (order.paymentStatus === 'Paid' && order.razorpayPaymentId === razorpayPaymentId) {
    await creditOrderEscrowIdempotently(order);
    return { order, alreadyPaid: true };
  }

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: { $ne: 'Paid' } },
    {
      $set: {
        paymentStatus: 'Paid',
        orderStatus: order.orderStatus === 'Order Placed' ? 'Processing' : order.orderStatus,
        razorpayOrderId: razorpayOrderId || order.razorpayOrderId,
        razorpayPaymentId,
        'subOrders.$[pendingSub].status': 'CONFIRMED',
      },
      $push: {
        trackingHistory: {
          status: 'Payment Verified',
          location: 'Payment Gateway',
          timestamp: new Date(),
          note: `Razorpay payment ${razorpayPaymentId} verified via ${source}.`,
        },
      },
    },
    {
      arrayFilters: [{ 'pendingSub.status': 'PENDING_CONFIRMATION' }],
      returnDocument: 'after',
    }
  );

  if (!updated) {
    const current = await Order.findById(order._id);
    if (current?.paymentStatus === 'Paid' && current.razorpayPaymentId === razorpayPaymentId) {
      await creditOrderEscrowIdempotently(current);
      return { order: current, alreadyPaid: true };
    }
    const err = new Error('Order payment state conflict');
    err.statusCode = 409;
    throw err;
  }

  await creditOrderEscrowIdempotently(updated);

  try {
    const buyer = await User.findById(updated.user).select('email fullName');
    if (buyer?.email) {
      await sendOrderConfirmationEmail({
        to: buyer.email,
        fullName: buyer.fullName,
        order: updated,
      });
    }
  } catch {
    // Email failure never blocks payment verification
  }

  return { order: updated, alreadyPaid: false };
};

/**
 * Atomically debits unsettled escrow balance and records a REFUND_DEBIT ledger entry.
 */
export const debitSellerEscrowAmount = async ({
  sellerId,
  referenceId,
  amount,
  description,
  session = null,
}) => {
  if (!sellerId || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return null;
  const debitAmount = Number(amount);
  const sessionOpt = session ? { session } : {};

  const existingSeller = await SellerProfile.findById(sellerId, null, sessionOpt);
  if (!existingSeller) return null;

  const nextBalance = Math.max(0, Number(existingSeller.unsettledEscrowBalance || 0) - debitAmount);
  const actualDebit = Number(existingSeller.unsettledEscrowBalance || 0) - nextBalance;

  const updatedSeller = await SellerProfile.findByIdAndUpdate(
    sellerId,
    { $set: { unsettledEscrowBalance: nextBalance } },
    { returnDocument: 'after', ...sessionOpt }
  );

  const ledgerDoc = {
    sellerId,
    referenceType: 'REFUND_DEBIT',
    referenceId,
    amount: -Number((actualDebit || debitAmount).toFixed(2)),
    balanceAfter: updatedSeller ? updatedSeller.unsettledEscrowBalance : nextBalance,
    description,
  };

  if (session) {
    await SellerLedger.create([ledgerDoc], { session });
  } else {
    await SellerLedger.create(ledgerDoc);
  }

  return updatedSeller;
};

/**
 * Idempotently debits seller escrow across sub-orders on order cancellation.
 */
export const debitOrderEscrowIdempotently = async (order, session = null) => {
  if (!order || !Array.isArray(order.subOrders)) return;

  for (const part of order.subOrders) {
    if (!part.sellerId || !part.escrowCredited || part.escrowStatus === 'DEBITED_REFUND') {
      continue;
    }

    const claimed = await Order.findOneAndUpdate(
      {
        _id: order._id,
        subOrders: {
          $elemMatch: {
            subOrderNumber: part.subOrderNumber,
            escrowCredited: true,
            escrowStatus: { $ne: 'DEBITED_REFUND' },
          },
        },
      },
      { $set: { 'subOrders.$.escrowStatus': 'DEBITED_REFUND' } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    );

    if (!claimed) continue;

    await debitSellerEscrowAmount({
      sellerId: part.sellerId,
      referenceId: part.subOrderNumber,
      amount: part.sellerNetPayout,
      description: `Escrow reversal on cancelled sub-order ${part.subOrderNumber}`,
      session,
    });
  }
};

