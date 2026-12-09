import Product from '../models/Product.js';

/**
 * Resolves a matching variant SKU on a product document from explicit variantSku
 * or item attributes ({ color, size }). Returns null if product has no matching variant.
 */
export const resolveVariantSkuForEntry = (product, entry) => {
  if (!product || !Array.isArray(product.variants) || product.variants.length === 0) {
    return null;
  }

  const explicitSku = entry?.variantSku ? String(entry.variantSku).trim() : '';
  if (explicitSku) {
    const exact = product.variants.find((v) => v.sku === explicitSku);
    return exact ? exact.sku : explicitSku;
  }

  const attrs = entry?.attributes || {};
  const attrColor = attrs.color || entry?.color || entry?.selectedColor;
  const attrSize = attrs.size || entry?.size || entry?.selectedSize;
  if (!attrColor && !attrSize) return null;

  const matched = product.variants.find((v) => {
    const va = v.attributes || {};
    const colorOk = !attrColor || String(va.color || '').toLowerCase() === String(attrColor).toLowerCase();
    const sizeOk = !attrSize || String(va.size || '').toLowerCase() === String(attrSize).toLowerCase();
    return colorOk && sizeOk;
  });

  return matched ? matched.sku : null;
};

/**
 * Atomically decrements both master stock and variant stock (when variantSku is given).
 */
export const decrementProductStock = async ({ productId, variantSku = null, quantity, session = null }) => {
  const sessionOpt = session ? { session } : {};

  if (variantSku) {
    return Product.findOneAndUpdate(
      {
        _id: productId,
        stock: { $gte: quantity },
        variants: {
          $elemMatch: {
            sku: variantSku,
            stock: { $gte: quantity },
            isActive: { $ne: false },
          },
        },
      },
      {
        $inc: {
          stock: -quantity,
          'variants.$.stock': -quantity,
        },
      },
      { returnDocument: 'after', ...sessionOpt }
    ).populate('sellerId');
  }

  return Product.findOneAndUpdate(
    { _id: productId, stock: { $gte: quantity } },
    { $inc: { stock: -quantity } },
    { returnDocument: 'after', ...sessionOpt }
  ).populate('sellerId');
};

/**
 * Restores master stock and (when present) matching variant stock by exact quantity.
 */
export const restoreProductStock = async ({ productId, variantSku = null, quantity = 1, session = null }) => {
  if (!productId || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) return null;
  const qty = Number(quantity);
  const sessionOpt = session ? { session } : {};

  if (variantSku) {
    const updatedVariant = await Product.findOneAndUpdate(
      { _id: productId, 'variants.sku': variantSku },
      { $inc: { stock: qty, 'variants.$.stock': qty } },
      { returnDocument: 'after', ...sessionOpt }
    );
    if (updatedVariant) return updatedVariant;
  }

  return Product.findByIdAndUpdate(
    productId,
    { $inc: { stock: qty } },
    { returnDocument: 'after', ...sessionOpt }
  );
};
