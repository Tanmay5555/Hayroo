import express from 'express';
import {
  applyToBecomeSeller,
  submitKYC,
  getKYCStatus,
  getSellerProducts,
  createSellerProduct,
  updateSellerProduct,
  deleteSellerProduct,
  getSellerOrders,
  generateShippingLabel,
  getSellerLedger,
} from '../controllers/sellerController.js';
import { authenticate, authorize } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(authenticate);

// Authenticated customer onboarding ("Become a Seller")
router.post('/apply', applyToBecomeSeller);

router.use(authorize('SELLER', 'ADMIN'));

router.post('/kyc/submit', submitKYC);
router.get('/kyc/status', getKYCStatus);
router.get('/products', getSellerProducts);
router.post('/products', createSellerProduct);
router.put('/products/:id', updateSellerProduct);
router.delete('/products/:id', deleteSellerProduct);
router.get('/orders', getSellerOrders);
router.post('/orders/:subOrderId/generate-label', generateShippingLabel);
router.get('/ledger', getSellerLedger);

export default router;
