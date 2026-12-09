import Razorpay from 'razorpay';
import crypto from 'crypto';

const getRazorpayKeys = () => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const isPlaceholder =
    !keyId ||
    !keySecret ||
    keyId.includes('YourTestKeyId') ||
    keySecret.includes('YourRazorpaySecretKey');
  return {
    keyId,
    keySecret,
    webhookSecret,
    isConfigured: !isPlaceholder,
  };
};

export const getPublicRazorpayKey = () => {
  const { keyId, isConfigured } = getRazorpayKeys();
  if (isConfigured) return keyId;
  return process.env.NODE_ENV !== 'production' ? 'rzp_test_hayroo2026' : '';
};

export const createRazorpayOrderService = async (amount, currency = 'INR', receipt = 'receipt_1') => {
  const { keyId, keySecret, isConfigured } = getRazorpayKeys();
  const isTest = process.env.NODE_ENV === 'test';

  if (isConfigured && !isTest) {
    const razorpayInstance = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
    return await razorpayInstance.orders.create({
      amount: Math.round(Number(amount) * 100),
      currency,
      receipt,
    });
  }

  if (process.env.NODE_ENV === 'production' && !isConfigured) {
    throw new Error('Razorpay payment gateway is not configured for production');
  }

  return {
    id: `order_rzp_${Date.now()}_${crypto.randomInt(100, 999)}`,
    entity: 'order',
    amount: Math.round(Number(amount) * 100),
    amount_paid: 0,
    amount_due: Math.round(Number(amount) * 100),
    currency,
    receipt,
    status: 'created',
    attempts: 0,
    created_at: Math.floor(Date.now() / 1000),
  };
};

export const verifyRazorpaySignatureService = (razorpayOrderId, razorpayPaymentId, razorpaySignature) => {
  const { keySecret, isConfigured } = getRazorpayKeys();

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }

  if (!isConfigured) {
    if (process.env.NODE_ENV === 'production') {
      return false;
    }
    return true;
  }

  const body = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(body)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  const receivedBuf = Buffer.from(String(razorpaySignature), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
};

export const fetchRazorpayPaymentService = async (razorpayPaymentId, expectedOrder = null) => {
  const { keyId, keySecret, isConfigured } = getRazorpayKeys();
  const isTest = process.env.NODE_ENV === 'test';

  if (isConfigured && !isTest) {
    const razorpayInstance = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
    return await razorpayInstance.payments.fetch(razorpayPaymentId);
  }

  if (process.env.NODE_ENV === 'production' && !isConfigured) {
    throw new Error('Razorpay payment gateway is not configured for production');
  }

  return {
    id: razorpayPaymentId,
    status: 'captured',
    amount: expectedOrder ? Math.round(Number(expectedOrder.grandTotal) * 100) : undefined,
    order_id: expectedOrder?.razorpayOrderId,
  };
};

export const verifyRazorpayWebhookSignatureService = (rawBody, signature) => {
  const { webhookSecret } = getRazorpayKeys();
  const secret = webhookSecret && !webhookSecret.includes('YourWebhookSecret') ? webhookSecret : '';

  if (!secret || !signature || !rawBody) {
    return false;
  }

  const payloadBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(payloadBuffer)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedSignature, 'utf8');
  const receivedBuf = Buffer.from(String(signature), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
};

export const refundRazorpayPaymentService = async (razorpayPaymentId, amountInInr) => {
  const { keyId, keySecret, isConfigured } = getRazorpayKeys();
  const isTest = process.env.NODE_ENV === 'test';

  if (!razorpayPaymentId || razorpayPaymentId.startsWith('pay_mock_')) {
    return null;
  }

  if (isConfigured && !isTest) {
    const razorpayInstance = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
    return await razorpayInstance.payments.refund(razorpayPaymentId, {
      amount: Math.round(Number(amountInInr) * 100),
    });
  }

  return {
    id: `rfnd_${Date.now()}_${crypto.randomInt(100, 999)}`,
    payment_id: razorpayPaymentId,
    amount: Math.round(Number(amountInInr) * 100),
    status: 'processed',
  };
};
