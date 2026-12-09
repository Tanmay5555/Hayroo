import express from 'express';
import {
  createPaymentOrder,
  verifyPayment,
  handleRazorpayWebhook,
} from '../controllers/paymentController.js';
import { authenticate } from '../middleware/authMiddleware.js';

const router = express.Router();

// Public webhook verified via X-Razorpay-Signature HMAC
router.post('/razorpay/webhook', handleRazorpayWebhook);

// Authenticated customer payment endpoints
router.use(authenticate);
router.post('/razorpay/create-order', createPaymentOrder);
router.post('/razorpay/verify', verifyPayment);

export default router;
