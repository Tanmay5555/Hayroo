export const FREE_SHIPPING_THRESHOLD = 999;
export const STANDARD_SHIPPING_FEE = 99;

/**
 * Computes seller/order shipping fee consistently across cart and checkout.
 * Orders strictly above zero and below FREE_SHIPPING_THRESHOLD incur STANDARD_SHIPPING_FEE.
 */
export const computeShippingFee = (subtotal) => {
  const numericSubtotal = Number(subtotal || 0);
  if (numericSubtotal <= 0 || numericSubtotal >= FREE_SHIPPING_THRESHOLD) {
    return 0;
  }
  return STANDARD_SHIPPING_FEE;
};
