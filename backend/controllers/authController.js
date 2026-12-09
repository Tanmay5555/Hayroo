import crypto from 'crypto';
import User from '../models/User.js';
import SellerProfile from '../models/SellerProfile.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import { generateTokens, setAuthCookies, clearAuthCookies, verifyRefreshToken, issueCsrfToken } from '../utils/jwt.js';
import { firebaseAuth } from '../config/firebase.js';
import { supabaseAdmin } from '../config/supabase.js';
import {
  sendEmailVerificationEmail,
  sendPasswordResetEmail,
  sendSmsOtp,
} from '../services/notificationService.js';

const hashToken = (rawToken) =>
  crypto.createHash('sha256').update(String(rawToken)).digest('hex');

const getClientBaseUrl = () =>
  (process.env.CLIENT_URL || 'https://hayroo-mocha.vercel.app').replace(/\/+$/, '');

const FIREBASE_REGISTRABLE_ROLES = ['CUSTOMER', 'SELLER'];

// @desc    Request Phone OTP
// @route   POST /api/v1/auth/phone/otp-request
export const requestPhoneOtp = asyncHandler(async (req, res) => {
  const { phoneNumber } = req.body;
  if (!phoneNumber || typeof phoneNumber !== 'string' || phoneNumber.trim().length < 10) {
    return sendError(res, 400, 'Please provide a valid phone number');
  }

  const normalizedPhone = phoneNumber.trim();
  const existingUser = await User.findOne({ phoneNumber: normalizedPhone });
  if (existingUser?.isActive === false) {
    return sendError(res, 403, 'Account is suspended. Please contact support.');
  }
  if (existingUser?.otpLockedUntil && new Date() < new Date(existingUser.otpLockedUntil)) {
    return sendError(res, 429, 'Too many OTP attempts. Please try again later.');
  }

  const otp = crypto.randomInt(100000, 999999).toString();
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

  const smsResult = await sendSmsOtp({ phoneNumber: normalizedPhone, otp });
  if (!smsResult.sent && process.env.NODE_ENV === 'production') {
    return sendError(
      res,
      503,
      'SMS OTP delivery service is currently unavailable. Please sign in with Email or Google.'
    );
  }

  if (!existingUser) {
    await User.create({
      fullName: `User ${normalizedPhone.slice(-4)}`,
      phoneNumber: normalizedPhone,
      role: 'CUSTOMER',
      isPhoneVerified: false,
      otpCode: otp,
      otpExpiresAt: expiresAt,
      otpAttempts: 0,
      otpLockedUntil: null,
    });
  } else {
    existingUser.otpCode = otp;
    existingUser.otpExpiresAt = expiresAt;
    existingUser.otpAttempts = 0;
    existingUser.otpLockedUntil = null;
    await existingUser.save();
  }

  return sendResponse(res, 200, '6-digit OTP sent successfully via SMS', {
    message: 'OTP sent to ' + normalizedPhone,
    expiresInSeconds: 300,
  });
});

// @desc    Verify Phone OTP & Login
// @route   POST /api/v1/auth/phone/otp-verify
export const verifyPhoneOtp = asyncHandler(async (req, res) => {
  const { phoneNumber, otp } = req.body;
  if (!phoneNumber || !otp) {
    return sendError(res, 400, 'Please provide phone number and OTP');
  }

  const user = await User.findOne({ phoneNumber: String(phoneNumber).trim() });
  if (!user) {
    return sendError(res, 404, 'No account found with this phone number. Request OTP first.');
  }
  if (user.isActive === false) {
    return sendError(res, 403, 'Account is suspended. Please contact support.');
  }
  if (user.otpLockedUntil && new Date() < new Date(user.otpLockedUntil)) {
    return sendError(res, 429, 'Too many invalid OTP attempts. Please try again later.');
  }

  if (!user.otpCode || !user.otpExpiresAt || new Date() > new Date(user.otpExpiresAt)) {
    return sendError(res, 400, 'OTP code has expired. Please request a new code.');
  }

  const isMatch = String(user.otpCode) === String(otp).trim();
  if (!isMatch) {
    user.otpAttempts = Number(user.otpAttempts || 0) + 1;
    if (user.otpAttempts >= 5) {
      user.otpLockedUntil = new Date(Date.now() + 15 * 60 * 1000);
      await user.save();
      return sendError(res, 429, 'Too many invalid OTP attempts. Account temporarily locked for 15 minutes.');
    }
    await user.save();
    return sendError(res, 400, 'Invalid or expired OTP code');
  }

  user.isPhoneVerified = true;
  user.otpCode = null;
  user.otpExpiresAt = null;
  user.otpAttempts = 0;
  user.otpLockedUntil = null;
  await user.save();

  const { accessToken, refreshToken, user: userPayload } = generateTokens(user);
  setAuthCookies(res, accessToken, refreshToken);

  return sendResponse(res, 200, 'Phone verified and authenticated successfully', {
    accessToken,
    refreshToken,
    user: userPayload,
  });
});

// @desc    Register a new user with email & password (always starts as CUSTOMER)
// @route   POST /api/v1/auth/register
export const register = asyncHandler(async (req, res) => {
  const { name, fullName, email, password, phone, phoneNumber } = req.body;
  const targetEmail = (email || '').toLowerCase().trim();
  const targetPhone = (phoneNumber || phone || `+919876${crypto.randomInt(100000, 999999)}`).trim();

  if (!password || String(password).length < 8) {
    return sendError(res, 400, 'Please provide a password of at least 8 characters');
  }

  if (targetEmail) {
    const existing = await User.findOne({ email: targetEmail });
    if (existing) {
      return sendError(res, 400, 'User with this email already exists');
    }
  }

  const finalRole = 'CUSTOMER';

  const user = new User({
    fullName: fullName || name || 'Shopper',
    email: targetEmail,
    phoneNumber: targetPhone,
    role: finalRole,
    isEmailVerified: false,
  });

  let rawVerifyToken = null;
  if (targetEmail) {
    rawVerifyToken = crypto.randomBytes(32).toString('hex');
    user.emailVerificationTokenHash = hashToken(rawVerifyToken);
    user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  }

  await user.setPassword(password);
  await user.save();

  // If registering as SELLER, create an initial SellerProfile
  if (finalRole === 'SELLER') {
    const storeSlug = `store-${user._id.toString().slice(-6)}`;
    const seller = await SellerProfile.create({
      userId: user._id,
      businessName: `${user.fullName}'s Store`,
      businessEmail: targetEmail || `${storeSlug}@apexbazaar.com`,
      businessPhone: targetPhone,
      storeSlug,
      isApproved: false,
    });
    user.sellerProfileId = seller._id;
    await user.save();
  }

  const { accessToken, refreshToken, user: userPayload } = generateTokens(user);
  setAuthCookies(res, accessToken, refreshToken);

  if (targetEmail && rawVerifyToken) {
    const verifyUrl = `${getClientBaseUrl()}/verify-email?token=${rawVerifyToken}`;
    sendEmailVerificationEmail({
      to: targetEmail,
      fullName: user.fullName,
      verifyUrl,
      rawToken: rawVerifyToken,
    }).catch(() => {});
  }

  return sendResponse(res, 201, 'User registered successfully', {
    accessToken,
    refreshToken,
    user: userPayload,
  });
});

// @desc    Login user with email/phone & password
// @route   POST /api/v1/auth/login
export const login = asyncHandler(async (req, res) => {
  const { email, phoneNumber, phone, password } = req.body;

  if (!password || (!email && !phoneNumber && !phone)) {
    return sendError(res, 400, 'Please provide identifier (email or phone) and password');
  }

  const query = {};
  if (email) query.email = email.toLowerCase().trim();
  else query.phoneNumber = phoneNumber || phone;

  const user = await User.findOne(query);
  if (!user || !(await user.comparePassword(password))) {
    return sendError(res, 401, 'Invalid credentials');
  }
  if (user.isActive === false) {
    return sendError(res, 403, 'Account is suspended. Please contact support.');
  }

  const { accessToken, refreshToken, user: userPayload } = generateTokens(user);
  setAuthCookies(res, accessToken, refreshToken);

  return sendResponse(res, 200, 'Logged in successfully', {
    accessToken,
    refreshToken,
    user: userPayload,
  });
});

// @desc    Refresh access token
// @route   POST /api/v1/auth/refresh
export const refreshToken = asyncHandler(async (req, res) => {
  const token = req.cookies.refreshToken || req.body.refreshToken;
  if (!token) {
    return sendError(res, 401, 'Refresh token missing');
  }

  try {
    const decoded = verifyRefreshToken(token);
    const user = await User.findById(decoded.id);
    if (!user) {
      return sendError(res, 401, 'User associated with refresh token not found');
    }
    if (user.isActive === false) {
      clearAuthCookies(res);
      return sendError(res, 403, 'Account is suspended. Please contact support.');
    }

    const { accessToken, refreshToken: newRefreshToken, user: userPayload } = generateTokens(user);
    setAuthCookies(res, accessToken, newRefreshToken);

    return sendResponse(res, 200, 'Token refreshed successfully', {
      accessToken,
      refreshToken: newRefreshToken,
      user: userPayload,
    });
  } catch (err) {
    clearAuthCookies(res);
    return sendError(res, 401, 'Invalid or expired refresh token', err.message);
  }
});

// @desc    Logout user
// @route   POST /api/v1/auth/logout
export const logout = asyncHandler(async (req, res) => {
  clearAuthCookies(res);
  return sendResponse(res, 200, 'Logged out successfully');
});

// @desc    Request hashed password reset email (always returns generic 200)
// @route   POST /api/v1/auth/forgot-password
export const forgotPassword = asyncHandler(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
  const genericMsg = 'If an account exists for this email, a password reset link has been sent.';

  if (!email) {
    return sendError(res, 400, 'Please provide a valid email address');
  }

  const user = await User.findOne({ email });
  if (user && user.isActive !== false) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    user.resetPasswordTokenHash = hashToken(rawToken);
    user.resetPasswordExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await user.save();

    const resetUrl = `${getClientBaseUrl()}/reset-password?token=${rawToken}`;
    await sendPasswordResetEmail({
      to: user.email,
      fullName: user.fullName,
      resetUrl,
      rawToken,
    }).catch(() => {});
  }

  return sendResponse(res, 200, genericMsg, { requested: true });
});

// @desc    Reset password using single-use hashed token
// @route   POST /api/v1/auth/reset-password
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  if (!token || typeof token !== 'string') {
    return sendError(res, 400, 'Valid reset token is required');
  }
  if (!password || String(password).length < 8) {
    return sendError(res, 400, 'Password must be at least 8 characters');
  }

  const tokenHash = hashToken(token.trim());
  const user = await User.findOne({
    resetPasswordTokenHash: tokenHash,
    resetPasswordExpiresAt: { $gt: new Date() },
  });

  if (!user) {
    return sendError(res, 400, 'Invalid or expired password reset token');
  }

  if (user.isActive === false) {
    return sendError(res, 403, 'Account is suspended. Please contact support.');
  }

  await user.setPassword(password);
  user.resetPasswordTokenHash = null;
  user.resetPasswordExpiresAt = null;
  await user.save();

  return sendResponse(res, 200, 'Password has been reset successfully. You can now sign in.');
});

// @desc    Verify email ownership via single-use token
// @route   POST /api/v1/auth/verify-email
export const verifyEmail = asyncHandler(async (req, res) => {
  const rawToken = req.body?.token || req.query?.token;
  if (!rawToken || typeof rawToken !== 'string') {
    return sendError(res, 400, 'Verification token is required');
  }

  const tokenHash = hashToken(rawToken.trim());
  const user = await User.findOne({
    emailVerificationTokenHash: tokenHash,
    emailVerificationExpiresAt: { $gt: new Date() },
  });

  if (!user) {
    return sendError(res, 400, 'Invalid or expired email verification token');
  }

  user.isEmailVerified = true;
  user.emailVerificationTokenHash = null;
  user.emailVerificationExpiresAt = null;
  await user.save();

  return sendResponse(res, 200, 'Email verified successfully');
});

// @desc    Get current user profile
// @route   GET /api/v1/auth/me
export const getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('-passwordHash');
  return sendResponse(res, 200, 'User profile fetched successfully', {
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      phoneNumber: user.phoneNumber,
      role: user.role,
      avatarUrl: user.avatarUrl,
      sellerProfileId: user.sellerProfileId,
      addresses: user.addresses,
    },
  });
});

// @desc    Verify Firebase ID Token & Synchronize with Supabase / Database
// @route   POST /api/v1/auth/firebase-login
export const firebaseLogin = asyncHandler(async (req, res) => {
  const { idToken, targetRole, fullName, email: inputEmail, phoneNumber: inputPhone } = req.body;
  const token = idToken || req.headers.authorization?.replace(/^Bearer\s+/, '');

  if (!token) {
    return sendError(res, 400, 'Firebase ID Token is required');
  }

  try {
    // 1. Verify token via Firebase Admin SDK
    const decoded = await firebaseAuth.verifyIdToken(token);
    const { uid, phone_number, email } = decoded;

    const actualPhone = phone_number || inputPhone;
    const userEmail = (email || inputEmail || '').toLowerCase().trim();
    const desiredRole = (targetRole || decoded.role || 'CUSTOMER').toUpperCase();
    const finalRole = FIREBASE_REGISTRABLE_ROLES.includes(desiredRole) ? desiredRole : 'CUSTOMER';

    // 2. Lookup existing user by firebaseUid, email, or actual phone
    const searchConditions = [{ firebaseUid: uid }];
    if (userEmail) searchConditions.push({ email: userEmail });
    if (actualPhone) searchConditions.push({ phoneNumber: actualPhone });

    let user = await User.findOne({ $or: searchConditions });

    if (!user) {
      const generatedPhone = actualPhone || `+91987${Date.now().toString().slice(-7)}`;
      user = new User({
        fullName: fullName || decoded.name || `User ${generatedPhone.slice(-4)}`,
        phoneNumber: generatedPhone,
        email: userEmail,
        firebaseUid: uid,
        role: finalRole,
        isPhoneVerified: true,
      });

      await user.save();

      // If registered as SELLER, initialize a pending SellerProfile
      if (finalRole === 'SELLER') {
        const userPhone = generatedPhone;
        const sellerProfile = await SellerProfile.create({
          userId: user._id,
          businessName: `${user.fullName}'s Enterprise`,
          storeSlug: `store-${uid.toLowerCase().slice(0, 8)}-${Date.now()}`,
          businessEmail: userEmail || `seller-${uid.slice(0, 6)}@apexbazaar.com`,
          businessPhone: userPhone,
          commissionPercent: 10.0,
          isApproved: false,
        });
        user.sellerProfileId = sellerProfile._id;
        await user.save();
      }
    } else {
      if (user.isActive === false) {
        return sendError(res, 403, 'Account is suspended. Please contact support.');
      }
      // Link firebaseUid if not set
      if (!user.firebaseUid) {
        user.firebaseUid = uid;
      }
      user.isPhoneVerified = true;
      await user.save();
    }

    // 3. Set Firebase Custom User Claims (role propagation)
    try {
      await firebaseAuth.setCustomUserClaims(uid, {
        role: user.role,
        userId: user._id.toString(),
      });
    } catch (claimErr) {
      console.warn(`Failed to set Firebase custom claims: ${claimErr.message}`);
    }

    // 4. Synchronize with Supabase PostgreSQL users table
    try {
      if (supabaseAdmin?.from) {
        await supabaseAdmin.from('users').insert({
          id: user._id.toString(),
          firebase_uid: uid,
          phone_number: user.phoneNumber,
          email: user.email,
          role: user.role,
          full_name: user.fullName,
        });
      }
    } catch (supaErr) {
      console.warn(`Supabase sync notice: ${supaErr.message}`);
    }

    // 5. Generate platform JWT tokens
    const { accessToken, refreshToken, user: userPayload } = generateTokens(user);
    setAuthCookies(res, accessToken, refreshToken);

    return sendResponse(res, 200, 'Authenticated via Firebase successfully', {
      accessToken,
      refreshToken,
      firebaseUid: uid,
      user: userPayload,
    });
  } catch (err) {
    console.error('❌ Firebase Login Error Details:', err);
    return sendError(
      res,
      401,
      `Firebase authentication failed: ${err.message}`
    );
  }
});

// @desc    Issue double-submit CSRF token cookie + header
// @route   GET /api/v1/auth/csrf-token
export const getCsrfToken = asyncHandler(async (req, res) => {
  const csrfToken = issueCsrfToken(res);
  return sendResponse(res, 200, 'CSRF token issued', { csrfToken });
});
