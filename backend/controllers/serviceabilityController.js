import { asyncHandler } from '../utils/asyncHandler.js';
import { sendResponse, sendError } from '../utils/apiResponse.js';
import {
  FREE_SHIPPING_THRESHOLD,
  STANDARD_SHIPPING_FEE,
} from '../config/commerceConstants.js';

const PINCODE_REGEX = /^[1-9][0-9]{5}$/;

const ZONE_MAP = {
  1: 'Delhi NCR / North India',
  2: 'Uttar Pradesh & Uttarakhand',
  3: 'Rajasthan & Gujarat',
  4: 'Maharashtra, MP & Goa',
  5: 'Karnataka, Telangana & AP',
  6: 'Tamil Nadu & Kerala',
  7: 'East & Northeast India',
  8: 'Bihar & Jharkhand',
};

const METRO_PREFIX_META = [
  { prefix: '560', region: 'Bengaluru Metro Hub', estimatedDays: '1-2 Business Days', minDays: 1, maxDays: 2 },
  { prefix: '110', region: 'New Delhi NCR Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '400', region: 'Mumbai Metro Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '500', region: 'Hyderabad Metro Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '600', region: 'Chennai Metro Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '411', region: 'Pune Metro Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '700', region: 'Kolkata Metro Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '380', region: 'Ahmedabad Metro Hub', estimatedDays: '2-3 Business Days', minDays: 2, maxDays: 3 },
  { prefix: '79', region: 'Northeast Regional Circle', estimatedDays: '5-7 Business Days', minDays: 5, maxDays: 7 },
  { prefix: '744', region: 'Andaman & Nicobar Circle', estimatedDays: '5-7 Business Days', minDays: 5, maxDays: 7 },
  { prefix: '19', region: 'Jammu & Kashmir / Ladakh Circle', estimatedDays: '5-7 Business Days', minDays: 5, maxDays: 7 },
];

// Non-serviceable restricted defence/APO pincodes
const UNSERVICEABLE_PREFIXES = ['90'];

/**
 * Resolve estimated delivery window, region label, and COD availability for a 6-digit Indian pincode.
 */
// @desc    Check delivery serviceability by Indian postal pincode
// @route   GET /api/v1/serviceability?pincode=560038
export const checkPincodeServiceability = asyncHandler(async (req, res) => {
  const rawPincode = String(req.query.pincode || '').trim();
  if (!PINCODE_REGEX.test(rawPincode)) {
    return sendError(res, 400, 'Please enter a valid 6-digit Indian postal pincode');
  }

  if (UNSERVICEABLE_PREFIXES.some((prefix) => rawPincode.startsWith(prefix))) {
    return sendResponse(res, 200, 'Pincode serviceability checked', {
      pincode: rawPincode,
      serviceable: false,
      codAvailable: false,
      region: 'Restricted Zone',
      estimatedDays: 'Unavailable',
      freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
      shippingFee: STANDARD_SHIPPING_FEE,
    });
  }

  const matchedHub = METRO_PREFIX_META.find((entry) => rawPincode.startsWith(entry.prefix));
  const region = matchedHub?.region || ZONE_MAP[rawPincode[0]] || 'Pan-India Regional';
  const estimatedDays = matchedHub?.estimatedDays || '3-5 Business Days';
  const minDays = matchedHub?.minDays || 3;
  const maxDays = matchedHub?.maxDays || 5;

  return sendResponse(res, 200, 'Delivery available for this pincode', {
    pincode: rawPincode,
    serviceable: true,
    codAvailable: true,
    codMaxOrderValue: 50000,
    region,
    estimatedDays,
    minDays,
    maxDays,
    freeShippingThreshold: FREE_SHIPPING_THRESHOLD,
    shippingFee: STANDARD_SHIPPING_FEE,
  });
});
