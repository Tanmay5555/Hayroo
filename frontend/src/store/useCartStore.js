import { create } from 'zustand';
import apiClient from '../api/axios';
import toast from 'react-hot-toast';
import { FREE_SHIPPING_THRESHOLD, STANDARD_SHIPPING_FEE } from '../config/commerceConstants';

const normalizeAttr = (value) => String(value || '').trim().toLowerCase();

export const resolveCartItemStock = (product, selectedColor = '', selectedSize = '') => {
  if (!product) return 99;
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length > 0 && (selectedColor || selectedSize)) {
    const targetColor = normalizeAttr(selectedColor);
    const targetSize = normalizeAttr(selectedSize);
    const matched = variants.find((v) => {
      if (v.isActive === false) return false;
      const attrs = v.attributes || {};
      const vColor = normalizeAttr(attrs.color || attrs.Color || v.color);
      const vSize = normalizeAttr(attrs.size || attrs.Size || v.size);
      return (!targetColor || vColor === targetColor) && (!targetSize || vSize === targetSize);
    });
    if (matched && Number.isFinite(Number(matched.stock))) {
      return Math.max(0, Number(matched.stock));
    }
  }
  return product.stock !== undefined && product.stock !== null
    ? Math.max(0, Number(product.stock))
    : 99;
};

export const useCartStore = create((set, get) => ({
  cartItems: [], // array of { _id, product: {...}, quantity, selectedColor, selectedSize, price }
  appliedCoupon: null,
  isCartDrawerOpen: false,
  isLoading: false,

  setCartDrawerOpen: (isOpen) => set({ isCartDrawerOpen: isOpen }),

  clearLocalCart: () =>
    set({ cartItems: [], appliedCoupon: null, isCartDrawerOpen: false }),

  fetchCart: async () => {
    set({ isLoading: true });
    try {
      const res = await apiClient.get('/cart', { silentError: true });
      const cartData = res.data.data;
      if (cartData && Array.isArray(cartData.items)) {
        const persistedCoupon = cartData.couponCode
          ? {
              code: cartData.couponCode,
              discountAmount: cartData.summary?.discountTotal || 0,
              discountPercent: cartData.coupon?.discountPercent || 0,
            }
          : cartData.coupon || null;
        set({
          cartItems: cartData.items.filter((item) => item.product != null),
          appliedCoupon: persistedCoupon,
          isLoading: false,
        });
      } else {
        set({ isLoading: false });
      }
    } catch {
      set({ isLoading: false });
    }
  },

  addToCart: async (product, quantity = 1, selectedColor = '', selectedSize = '') => {
    const productId = product._id || product.id;
    const normColor = String(selectedColor || '').trim();
    const normSize = String(selectedSize || '').trim();
    const availableStock = resolveCartItemStock(product, normColor, normSize);

    if (availableStock <= 0) {
      toast.error(`${product.title} is currently out of stock.`);
      return false;
    }

    const previousItems = get().cartItems;
    const existingIndex = previousItems.findIndex((item) => {
      const itemProdId = item.product?._id || item.product?.id || item.product;
      return (
        itemProdId === productId &&
        String(item.selectedColor || '').trim() === normColor &&
        String(item.selectedSize || '').trim() === normSize
      );
    });

    const existingQty = existingIndex > -1 ? previousItems[existingIndex].quantity : 0;
    const targetQty = existingQty + quantity;
    if (targetQty > availableStock) {
      toast.error(`Only ${availableStock} unit(s) available in stock.`);
      return false;
    }

    const updated = [...previousItems];
    if (existingIndex > -1) {
      updated[existingIndex] = {
        ...updated[existingIndex],
        quantity: targetQty,
      };
    } else {
      updated.push({
        _id: `temp-${Date.now()}`,
        product,
        quantity,
        selectedColor: normColor,
        selectedSize: normSize,
        price: product.price,
      });
    }

    set({ cartItems: updated, isCartDrawerOpen: true });

    try {
      const res = await apiClient.post(
        '/cart/add',
        {
          productId,
          quantity,
          selectedColor: normColor,
          selectedSize: normSize,
        },
        { silentError: true }
      );
      if (res.data.data?.items) {
        set({ cartItems: res.data.data.items.filter((i) => i.product != null) });
      }
      toast.success(`Added "${product.title}" to cart.`);
      return true;
    } catch (err) {
      set({ cartItems: previousItems });
      toast.error(err.response?.data?.message || 'Unable to add item to cart.');
      return false;
    }
  },

  updateQuantity: async (itemId, newQty) => {
    if (newQty <= 0) {
      return get().removeItem(itemId);
    }

    const previousItems = get().cartItems;
    const targetItem = previousItems.find((item) => item._id === itemId);
    if (targetItem) {
      const availableStock = resolveCartItemStock(
        targetItem.product,
        targetItem.selectedColor,
        targetItem.selectedSize
      );
      if (newQty > availableStock) {
        toast.error(`Only ${availableStock} unit(s) available in stock.`);
        return false;
      }
    }

    set({
      cartItems: previousItems.map((item) =>
        item._id === itemId ? { ...item, quantity: newQty } : item
      ),
    });

    try {
      const res = await apiClient.put(
        `/cart/items/${itemId}`,
        { quantity: newQty },
        { silentError: true }
      );
      if (res.data.data?.items) {
        set({ cartItems: res.data.data.items.filter((i) => i.product != null) });
      }
      return true;
    } catch (err) {
      set({ cartItems: previousItems });
      toast.error(err.response?.data?.message || 'Could not update item quantity.');
      return false;
    }
  },

  removeItem: async (itemId) => {
    const previousItems = get().cartItems;
    set({
      cartItems: previousItems.filter((item) => item._id !== itemId),
    });

    try {
      const res = await apiClient.delete(`/cart/items/${itemId}`, { silentError: true });
      if (res.data.data?.items) {
        set({ cartItems: res.data.data.items.filter((i) => i.product != null) });
      }
      toast.success('Item removed from cart');
      return true;
    } catch (err) {
      set({ cartItems: previousItems });
      toast.error(err.response?.data?.message || 'Could not remove item from cart.');
      return false;
    }
  },

  clearCart: async () => {
    set({ cartItems: [], appliedCoupon: null });
    try {
      await apiClient.delete('/cart/clear');
    } catch {
      // ignore
    }
  },

  applyCoupon: async (code) => {
    const subtotal = get().getSubtotal();
    try {
      const res = await apiClient.post('/coupons/apply', { code, cartSubtotal: subtotal });
      set({ appliedCoupon: res.data.data });
      toast.success(`Coupon ${code.toUpperCase()} applied. Saved ₹${res.data.data.discountAmount}.`);
      return true;
    } catch {
      return false;
    }
  },

  removeCoupon: () => {
    set({ appliedCoupon: null });
    toast.success('Coupon removed');
  },

  getSubtotal: () => {
    return get().cartItems.reduce((sum, item) => {
      const p = item.product || item;
      return sum + (p.price || 0) * (item.quantity || 1);
    }, 0);
  },

  getDiscountAmount: () => {
    const coupon = get().appliedCoupon;
    if (!coupon) return 0;
    return coupon.discountAmount || Math.round((get().getSubtotal() * coupon.discountPercent) / 100);
  },

  getShippingFee: () => {
    const subtotal = get().getSubtotal();
    return subtotal >= FREE_SHIPPING_THRESHOLD || subtotal === 0 ? 0 : STANDARD_SHIPPING_FEE;
  },

  getGrandTotal: () => {
    const subtotal = get().getSubtotal();
    const discount = get().getDiscountAmount();
    const shipping = get().getShippingFee();
    return Math.max(0, subtotal - discount + shipping);
  },
}));
