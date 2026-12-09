import crypto from 'crypto';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import { processChatMessage } from '../services/geminiChatService.js';
import ChatSession from '../models/ChatSession.js';

const hasChatSessionAccess = (session, req) => {
  if (!session) return true;
  if ((req.user?.role || '').toUpperCase() === 'ADMIN') return true;
  if (session.user) {
    return Boolean(req.user?._id && session.user.toString() === req.user._id.toString());
  }
  if (session.guestSessionId) {
    const reqGuestId = String(req.headers['x-guest-session-id'] || '').trim();
    return Boolean(reqGuestId && reqGuestId === session.guestSessionId);
  }
  return true;
};

// @desc    Send message to AI Chatbot
// @route   POST /api/v1/chat
export const chatWithMessage = asyncHandler(async (req, res) => {
  const { sessionId: rawSessionId, message } = req.body;
  const trimmedSessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : '';

  if (trimmedSessionId.toLowerCase() === 'guest-session') {
    return sendError(res, 400, 'Invalid chat session ID');
  }

  if (!message || !String(message).trim()) {
    return sendError(res, 400, 'Message content is required');
  }

  const sessionId = trimmedSessionId || `chat-${crypto.randomBytes(8).toString('hex')}`;
  const guestSessionId = String(req.headers['x-guest-session-id'] || '').trim() || null;

  const existing = await ChatSession.findOne({ sessionId }).select('user guestSessionId');
  if (existing && !hasChatSessionAccess(existing, req)) {
    return sendError(res, 403, 'Access denied: Chat session belongs to another user');
  }

  const response = await processChatMessage({
    sessionId,
    message,
    user: req.user,
    guestSessionId,
  });

  return sendResponse(res, 200, 'Chat response generated', {
    ...response,
    sessionId,
  });
});

// @desc    Get chat session history
// @route   GET /api/v1/chat/history/:sessionId
export const getChatHistory = asyncHandler(async (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  if (!sessionId || sessionId.toLowerCase() === 'guest-session') {
    return sendError(res, 400, 'Valid chat session ID is required');
  }

  const session = await ChatSession.findOne({ sessionId }).populate('messages.products');
  if (session && !hasChatSessionAccess(session, req)) {
    return sendError(res, 403, 'Access denied: You do not have permission to view this chat history');
  }

  return sendResponse(res, 200, 'Chat history retrieved', session ? session.messages : []);
});
