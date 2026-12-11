import Order from '../models/Order.js';

/**
 * Reports unhandled server exceptions to external error monitoring (webhook / Sentry DSN relay)
 * safely without throwing or blocking request error responses.
 */
export const reportServerException = async (err, context = {}) => {
  const payload = {
    level: 'error',
    message: err?.message || 'Unknown Server Error',
    stack: err?.stack,
    correlationId: context.correlationId || 'none',
    method: context.method,
    path: context.path,
    timestamp: new Date().toISOString(),
  };

  const webhookUrl = (process.env.ERROR_WEBHOOK_URL || process.env.ALERT_WEBHOOK_URL || '').trim();
  if (webhookUrl && process.env.NODE_ENV !== 'test') {
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      // Never block response path if alerting sink is unreachable
    }
  }

  return payload;
};

/**
 * Evaluates order velocity and flags an alert when historical orders exist
 * but zero orders have been recorded over the trailing 60 minutes.
 */
export const getOrderVelocityMetrics = async () => {
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000);
  const twentyFourHoursAgo = new Date(now - 24 * 60 * 60 * 1000);

  const [ordersLastHour, ordersLast24Hours, totalOrders, latestOrder] = await Promise.all([
    Order.countDocuments({ createdAt: { $gte: oneHourAgo } }),
    Order.countDocuments({ createdAt: { $gte: twentyFourHoursAgo } }),
    Order.countDocuments({}),
    Order.findOne({}).sort({ createdAt: -1 }).select('createdAt orderId').lean(),
  ]);

  const zeroOrderAlert = totalOrders > 0 && ordersLastHour === 0;

  return {
    ordersLastHour,
    ordersLast24Hours,
    totalOrders,
    lastOrderAt: latestOrder?.createdAt || null,
    zeroOrderAlert,
    alertReason: zeroOrderAlert
      ? 'ZERO_ORDERS_LAST_HOUR: Orders dropped to zero despite prior store activity'
      : null,
  };
};
