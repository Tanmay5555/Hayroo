import express from 'express';
import {
  register,
  login,
  requestPhoneOtp,
  verifyPhoneOtp,
  refreshToken,
  logout,
  getMe,
  firebaseLogin,
  forgotPassword,
  resetPassword,
  verifyEmail,
  getCsrfToken,
} from '../controllers/authController.js';
import { authenticate } from '../middleware/authMiddleware.js';

const router = express.Router();

router.post('/phone/otp-request', requestPhoneOtp);
router.post('/phone/otp-verify', verifyPhoneOtp);
router.post('/firebase-login', firebaseLogin);
router.post('/register', register);
router.post('/login', login);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.post('/verify-email', verifyEmail);
router.post('/refresh', refreshToken);
router.post('/logout', logout);
router.get('/csrf-token', getCsrfToken);
router.get('/me', authenticate, getMe);

export default router;
