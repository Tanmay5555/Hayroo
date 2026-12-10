import crypto from 'crypto';
import SupportTicket from '../models/SupportTicket.js';
import NewsletterSubscriber from '../models/NewsletterSubscriber.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import { sendTransactionalEmail } from '../services/notificationService.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// @desc    Create customer support ticket
// @route   POST /api/v1/support/tickets
export const createSupportTicket = asyncHandler(async (req, res) => {
  const { fullName, email, phone = '', subject, orderNumber = '', message } = req.body;

  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanSubject = String(subject || '').trim();
  const cleanMessage = String(message || '').trim();

  if (cleanName.length < 2) {
    return sendError(res, 400, 'Please provide your full name (minimum 2 characters)');
  }
  if (!EMAIL_REGEX.test(cleanEmail)) {
    return sendError(res, 400, 'Please enter a valid email address');
  }
  if (cleanSubject.length < 3) {
    return sendError(res, 400, 'Please specify an inquiry subject');
  }
  if (cleanMessage.length < 10) {
    return sendError(res, 400, 'Message details must be at least 10 characters');
  }

  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ticketId = `SUP-${datePart}-${randomSuffix}`;

  const ticket = await SupportTicket.create({
    ticketId,
    user: req.user?._id || null,
    fullName: cleanName,
    email: cleanEmail,
    phone: String(phone || '').trim(),
    subject: cleanSubject,
    orderNumber: String(orderNumber || '').trim(),
    message: cleanMessage,
    status: 'OPEN',
  });

  await sendTransactionalEmail({
    to: cleanEmail,
    subject: `Hayroo Support Ticket Created [${ticket.ticketId}]`,
    text: `Hi ${cleanName}, we have received your support inquiry (${cleanSubject}) under ticket ${ticket.ticketId}. Our care team will respond within 4 business hours.`,
    type: 'SUPPORT_TICKET',
    meta: { ticketId: ticket.ticketId },
  });

  return sendResponse(res, 201, 'Support ticket created successfully', ticket);
});

// @desc    Get logged-in user's support tickets
// @route   GET /api/v1/support/tickets
export const getMySupportTickets = asyncHandler(async (req, res) => {
  const tickets = await SupportTicket.find({
    $or: [{ user: req.user._id }, { email: req.user.email }],
  }).sort({ createdAt: -1 });
  return sendResponse(res, 200, 'Support tickets retrieved', tickets);
});

// @desc    Subscribe email to product & restock newsletter
// @route   POST /api/v1/newsletter/subscribe
export const subscribeNewsletter = asyncHandler(async (req, res) => {
  const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
  const source = String(req.body?.source || 'footer').trim().slice(0, 40);

  if (!EMAIL_REGEX.test(cleanEmail)) {
    return sendError(res, 400, 'Please enter a valid email address');
  }

  const existing = await NewsletterSubscriber.findOne({ email: cleanEmail });
  if (existing) {
    if (!existing.isActive) {
      existing.isActive = true;
      await existing.save();
    }
    return sendResponse(res, 200, 'You are subscribed to Hayroo updates', {
      email: existing.email,
      alreadySubscribed: true,
    });
  }

  const subscriber = await NewsletterSubscriber.create({
    email: cleanEmail,
    isActive: true,
    source,
  });

  await sendTransactionalEmail({
    to: cleanEmail,
    subject: 'Welcome to Hayroo Product & Restock Updates',
    text: 'Thank you for subscribing to Hayroo catalog announcements and restock alerts.',
    type: 'NEWSLETTER_SUBSCRIBE',
  });

  return sendResponse(res, 201, 'Subscribed to Hayroo catalog updates', {
    email: subscriber.email,
    alreadySubscribed: false,
  });
});
