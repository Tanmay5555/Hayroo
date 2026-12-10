import express from 'express';
import { createSupportTicket, getMySupportTickets } from '../controllers/supportController.js';
import { authenticate, optionalAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

router.post('/tickets', optionalAuth, createSupportTicket);
router.get('/tickets', authenticate, getMySupportTickets);

export default router;
