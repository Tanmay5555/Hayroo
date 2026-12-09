import express from 'express';
import { checkPincodeServiceability } from '../controllers/serviceabilityController.js';

const router = express.Router();

router.get('/', checkPincodeServiceability);

export default router;
