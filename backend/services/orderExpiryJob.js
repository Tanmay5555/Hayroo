import Order from '../models/Order.js';
import { restoreProductStock } from '../utils/stockHelper.js';

const DEFAULT_PENDING_TTL_MS = 30 * 60 * 1000;

/**
 * Cancels stale Pending/Failed online payment orders past their 30-minute window
 * and atomically restores reserved inventory.
 */
export const expirePendingOnlineOrders = async (ttlMs = DEFAULT_PENDING_TTL_MS) => {
  const now = new Date();
  const cutoff = new Date(now.getTime() - ttlMs);

  const candidates = await Order.find({
    paymentMethod: { $ne: 'COD' },
    paymentStatus: { $in: ['Pending', 'Failed'] },
    orderStatus: 'Order Placed',
    $or: [
      { paymentExpiresAt: { $lte: now } },
      { paymentExpiresAt: { $exists: false }, createdAt: { $lte: cutoff } },
    ],
  }).select('_id');

  let expiredCount = 0;

  for (const candidate of candidates) {
    const expired = await Order.findOneAndUpdate(
      {
        _id: candidate._id,
        paymentMethod: { $ne: 'COD' },
        paymentStatus: { $in: ['Pending', 'Failed'] },
        orderStatus: 'Order Placed',
      },
      {
        $set: {
          paymentStatus: 'Failed',
          orderStatus: 'Cancelled',
          'subOrders.$[].status': 'CANCELLED',
        },
        $push: {
          trackingHistory: {
            status: 'Order Expired',
            location: 'System Scheduler',
            timestamp: now,
            note: 'Payment was not completed within 30 minutes. Stock released.',
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!expired) continue;

    for (const item of expired.items || []) {
      await restoreProductStock({
        productId: item.product,
        variantSku: item.variantSku || null,
        quantity: item.quantity,
      });
    }
    expiredCount += 1;
  }

  return expiredCount;
};

export const startOrderExpiryScheduler = (intervalMs = 5 * 60 * 1000) => {
  const timer = setInterval(() => {
    expirePendingOnlineOrders().catch((err) => {
      console.error('Order expiry job error:', err.message);
    });
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
};
