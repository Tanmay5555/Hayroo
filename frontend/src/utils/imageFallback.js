export const FALLBACK_PRODUCT_IMAGE = '/favicon.svg';

export const handleImageError = (event) => {
  const img = event?.currentTarget;
  if (!img || img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = FALLBACK_PRODUCT_IMAGE;
};
