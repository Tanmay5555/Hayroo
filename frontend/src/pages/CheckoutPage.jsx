import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  MapPin,
  Truck,
  CreditCard,
  Lock,
  ArrowRight,
  ArrowLeft,
  ShoppingBag,
  AlertCircle,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { useCartStore } from '../store/useCartStore';
import { useAuthStore } from '../store/useAuthStore';
import ConfirmationModal from '../components/ConfirmationModal';
import PincodeChecker from '../components/PincodeChecker';
import apiClient from '../api/axios';
import { useSeo } from '../hooks/useSeo';
import { getUtmParameters, clearUtmParameters } from '../utils/utmTracker';
import { trackBeginCheckout, trackPurchase } from '../utils/analytics';

const addressSchema = z.object({
  fullName: z.string().min(2, 'Full name is required (minimum 2 letters)'),
  phone: z.string().regex(/^[0-9]{10}$/, 'Enter a valid 10-digit mobile number'),
  addressLine1: z.string().min(5, 'Street address is required'),
  city: z.string().min(2, 'City is required'),
  state: z.string().min(2, 'State is required'),
  postalCode: z.string().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6-digit Indian postal pincode'),
});

const loadRazorpaySdk = () => {
  if (typeof window !== 'undefined' && typeof window.Razorpay === 'function') {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

export default function CheckoutPage() {
  const navigate = useNavigate();
  useSeo({
    title: 'Secure Checkout',
    description: 'Complete your Hayroo order with fast delivery, secure payment, and 1-year product warranty.',
    canonicalPath: '/checkout',
  });

  const { user, setAuthModal } = useAuthStore();
  const {
    cartItems,
    appliedCoupon,
    getSubtotal,
    getDiscountAmount,
    getShippingFee,
    getGrandTotal,
    clearCart,
  } = useCartStore();

  const [selectedAddressId, setSelectedAddressId] = useState(null);
  const [pincodePreview, setPincodePreview] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('COD'); // 'COD' | 'Razorpay'
  const [isProcessing, setIsProcessing] = useState(false);
  const [pendingOnlineOrder, setPendingOnlineOrder] = useState(null);
  const [paymentFailureMsg, setPaymentFailureMsg] = useState('');
  const [isConfirmOrderModalOpen, setIsConfirmOrderModalOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );

  const subtotal = getSubtotal();
  const discount = getDiscountAmount();
  const shipping = getShippingFee();
  const grandTotal = getGrandTotal();

  // Track begin checkout event
  React.useEffect(() => {
    if (cartItems.length > 0) {
      trackBeginCheckout(cartItems, subtotal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const defaultSavedAddress =
    user?.addresses?.find((a) => a.isDefault) || user?.addresses?.[0] || null;
  const normalizedUserPhone = String(user?.phoneNumber || user?.phone || '')
    .replace(/\D/g, '')
    .slice(-10);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
    getValues,
  } = useForm({
    resolver: zodResolver(addressSchema),
    defaultValues: {
      fullName: defaultSavedAddress?.fullName || user?.fullName || user?.name || '',
      phone:
        String(defaultSavedAddress?.phoneNumber || normalizedUserPhone || '')
          .replace(/\D/g, '')
          .slice(-10),
      addressLine1: defaultSavedAddress?.addressLine1 || defaultSavedAddress?.street || '',
      city: defaultSavedAddress?.city || '',
      state: defaultSavedAddress?.state || '',
      postalCode: defaultSavedAddress?.postalCode || defaultSavedAddress?.pincode || '',
    },
  });

  // Populate saved address once user profile hydrates (without clobbering manual edits)
  React.useEffect(() => {
    if (!user || isDirty) return;
    const preferred = user.addresses?.find((a) => a.isDefault) || user.addresses?.[0];
    if (preferred) {
      const zip = preferred.postalCode || preferred.pincode || '';
      setSelectedAddressId(preferred._id || null);
      setPincodePreview(zip);
      reset({
        fullName: preferred.fullName || user.fullName || user.name || '',
        phone: String(preferred.phoneNumber || user.phoneNumber || user.phone || '')
          .replace(/\D/g, '')
          .slice(-10),
        addressLine1: preferred.addressLine1 || preferred.street || '',
        city: preferred.city || '',
        state: preferred.state || '',
        postalCode: zip,
      });
    } else if (user.fullName || user.name) {
      setPincodePreview('');
      reset({
        fullName: user.fullName || user.name || '',
        phone: String(user.phoneNumber || user.phone || '').replace(/\D/g, '').slice(-10),
        addressLine1: '',
        city: '',
        state: '',
        postalCode: '',
      });
    }
  }, [user, isDirty, reset]);

  const handleSelectSavedAddress = (addr) => {
    const zip = addr.postalCode || addr.pincode || '';
    setSelectedAddressId(addr._id || null);
    setPincodePreview(zip);
    reset({
      fullName: addr.fullName || user?.fullName || user?.name || '',
      phone: String(addr.phoneNumber || user?.phoneNumber || user?.phone || '')
        .replace(/\D/g, '')
        .slice(-10),
      addressLine1: addr.addressLine1 || addr.street || '',
      city: addr.city || '',
      state: addr.state || '',
      postalCode: zip,
    });
  };

  // Triggered when form passes Zod validation
  const onFormSubmitValid = () => {
    if (!user) {
      setAuthModal(true, 'login');
      toast.error('Please sign in or create an account to place your order');
      return;
    }
    // Open Confirmation Modal before placing order
    setIsConfirmOrderModalOpen(true);
  };

  const openRazorpayCheckout = async (orderRecord, gatewayOrder, publicKey, shippingAddress) => {
    const sdkReady = await loadRazorpaySdk();
    if (!sdkReady || typeof window.Razorpay !== 'function') {
      setPaymentFailureMsg('Unable to load Razorpay Checkout SDK. Check your connection and click Retry Payment.');
      setIsProcessing(false);
      return;
    }

    const rzp = new window.Razorpay({
      key: publicKey,
      amount: gatewayOrder.amount,
      currency: gatewayOrder.currency || 'INR',
      name: 'Hayroo Marketplace',
      description: `Order #${orderRecord.orderId}`,
      order_id: gatewayOrder.id || gatewayOrder.orderId,
      prefill: {
        name: shippingAddress?.fullName || user?.fullName || '',
        email: user?.email || '',
        contact: shippingAddress?.phone || user?.phoneNumber || '',
      },
      handler: async (response) => {
        setIsProcessing(true);
        try {
          const verifyRes = await apiClient.post('/payments/razorpay/verify', {
            orderId: orderRecord._id,
            razorpayOrderId: response.razorpay_order_id,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          });
          const verifiedOrder = verifyRes.data?.data?.order || { ...orderRecord, paymentStatus: 'Paid' };
          setPendingOnlineOrder(null);
          setPaymentFailureMsg('');
          trackPurchase(verifiedOrder);
          clearUtmParameters();
          clearCart();
          toast.success(`Payment verified! Order #${verifiedOrder.orderId} confirmed.`);
          navigate(`/order-confirmation/${verifiedOrder.orderId}`, {
            state: { order: verifiedOrder },
            replace: true,
          });
        } catch (err) {
          const msg = err.response?.data?.message || 'Payment verification failed. Please retry payment.';
          setPaymentFailureMsg(msg);
          toast.error(msg);
        } finally {
          setIsProcessing(false);
        }
      },
      modal: {
        ondismiss: () => {
          setPaymentFailureMsg('Payment window closed before completion. You can retry payment safely using the same order.');
          setIsProcessing(false);
        },
      },
    });

    rzp.on('payment.failed', (resp) => {
      const reason = resp?.error?.description || 'Payment declined by bank/gateway. Please retry.';
      setPaymentFailureMsg(reason);
      setIsProcessing(false);
      toast.error(reason);
    });

    rzp.open();
  };

  const handleRetryPendingPayment = async () => {
    if (!pendingOnlineOrder) return;
    setIsProcessing(true);
    setPaymentFailureMsg('');
    try {
      const retryRes = await apiClient.post('/payments/razorpay/create-order', {
        orderId: pendingOnlineOrder._id,
      });
      const rzpData = retryRes.data.data;
      await openRazorpayCheckout(
        pendingOnlineOrder,
        { id: rzpData.orderId, amount: rzpData.amount, currency: rzpData.currency },
        rzpData.key,
        getValues()
      );
    } catch (err) {
      const msg = err.response?.data?.message || 'Unable to re-initiate payment. Please try again.';
      setPaymentFailureMsg(msg);
      setIsProcessing(false);
    }
  };

  // Execution after user confirms in the modal
  const executeOrderPlacement = async () => {
    setIsConfirmOrderModalOpen(false);
    setIsProcessing(true);
    setPaymentFailureMsg('');
    const formAddr = getValues();
    const shippingAddress = {
      fullName: formAddr.fullName,
      phone: formAddr.phone,
      addressLine1: formAddr.addressLine1,
      street: formAddr.addressLine1,
      city: formAddr.city,
      state: formAddr.state,
      postalCode: formAddr.postalCode,
      pincode: formAddr.postalCode,
    };

    try {
      const utmData = getUtmParameters();
      const orderRes = await apiClient.post(
        '/orders',
        {
          items: cartItems,
          shippingAddress,
          paymentMethod,
          couponCode: appliedCoupon?.code || undefined,
          discountAmount: discount,
          utmData,
        },
        {
          headers: {
            'Idempotency-Key': idempotencyKey,
          },
        }
      );

      const createdOrder = orderRes.data.data;

      if (paymentMethod === 'Razorpay') {
        setPendingOnlineOrder(createdOrder);
        clearCart();
        await openRazorpayCheckout(
          createdOrder,
          createdOrder.razorpayOrder || {
            id: createdOrder.razorpayOrderId,
            amount: Math.round(createdOrder.grandTotal * 100),
            currency: 'INR',
          },
          createdOrder.razorpayKey || import.meta.env.VITE_RAZORPAY_KEY_ID || '',
          shippingAddress
        );
        return;
      }

      trackPurchase(createdOrder);
      clearUtmParameters();
      clearCart();
      setIdempotencyKey(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      );
      toast.success(`Order #${createdOrder.orderId} booked successfully!`);
      navigate(`/order-confirmation/${createdOrder.orderId}`, {
        state: { order: createdOrder },
        replace: true,
      });
    } catch {
      toast.error('Unable to place order. Please review your details and try again.');
    } finally {
      if (paymentMethod === 'COD') {
        setIsProcessing(false);
      }
    }
  };

  // Empty cart fallback
  if (cartItems.length === 0 && !pendingOnlineOrder) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
        <h2 className="text-2xl font-bold font-heading text-[var(--color-text)]">
          No items in cart for checkout
        </h2>
        <p className="text-xs text-[var(--color-text-muted)]">
          Please add items to your shopping cart before proceeding to the checkout portal.
        </p>
        <Link to="/products" className="btn-primary btn-sm inline-block">
          Return to Catalog
        </Link>
      </div>
    );
  }

  // Pending / Failed Online Payment Retry State (reuses the same pending order)
  if (pendingOnlineOrder) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="card p-6 sm:p-8 bg-[var(--color-card)] border-[var(--color-border)] space-y-5 text-center">
          <div className="w-12 h-12 rounded-full bg-[var(--color-warning-bg)] text-[var(--color-warning)] flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-[var(--color-text)]">
              Complete Payment for Order #{pendingOnlineOrder.orderId}
            </h1>
            <p className="text-xs text-[var(--color-text-muted)]">
              Amount Payable: <strong className="text-[var(--color-text)]">₹{Number(pendingOnlineOrder.grandTotal || 0).toLocaleString('en-IN')}</strong>
            </p>
          </div>
          {paymentFailureMsg && (
            <div className="p-3 rounded bg-[var(--color-danger-bg)] text-[var(--color-danger)] text-xs font-medium">
              {paymentFailureMsg}
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
            <button
              type="button"
              disabled={isProcessing}
              onClick={handleRetryPendingPayment}
              className="btn-primary btn-sm"
            >
              {isProcessing ? 'Opening Razorpay...' : 'Retry Payment'}
            </button>
            <Link to="/account" className="btn-secondary btn-sm">
              View Pending Order
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Active Checkout Form View
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      
      {/* Title */}
      <div className="border-b border-[var(--color-border)] pb-4">
        <h1 className="text-2xl sm:text-3xl font-bold font-heading text-[var(--color-text)]">
          Secure Checkout
        </h1>
        <p className="text-xs text-[var(--color-text-muted)] mt-1 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-[var(--color-primary)]" aria-hidden="true" />
          <span>256-bit SSL encrypted order processing</span>
        </p>
      </div>

      <form onSubmit={handleSubmit(onFormSubmitValid)} className="grid lg:grid-cols-12 gap-8 items-start" noValidate>
        
        {/* Left Column: Delivery Address & Payment Method */}
        <div className="lg:col-span-8 space-y-6">
          
          {/* Shipping Address Details */}
          <div className="card p-6 bg-[var(--color-card)] border-[var(--color-border)] space-y-4">
            <h2 className="text-sm font-bold text-[var(--color-text)] uppercase tracking-wider flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
              1. Delivery Address
            </h2>

            {user?.addresses?.length > 0 && (
              <div className="space-y-2 pb-2 border-b border-[var(--color-border)]">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-muted)] block">
                  Saved Addresses
                </span>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {user.addresses.map((addr, idx) => {
                    const isSelected = selectedAddressId && addr._id === selectedAddressId;
                    return (
                      <button
                        key={addr._id || idx}
                        type="button"
                        onClick={() => handleSelectSavedAddress(addr)}
                        className={`text-left p-3 rounded-md border text-xs transition-colors ${
                          isSelected
                            ? 'border-[var(--color-primary)] bg-[var(--color-bg-subtle)]'
                            : 'border-[var(--color-border)] bg-[var(--color-card)] hover:border-[var(--color-primary)]/50'
                        }`}
                      >
                        <div className="font-bold text-[var(--color-text)] flex items-center justify-between gap-2">
                          <span className="truncate">{addr.fullName || user.fullName || `Address #${idx + 1}`}</span>
                          {addr.isDefault && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--color-primary)]/10 text-[var(--color-primary)] shrink-0">
                              Default
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--color-text-muted)] truncate mt-0.5">
                          {addr.addressLine1 || addr.street}
                        </p>
                        <p className="text-[11px] text-[var(--color-text-subtle)]">
                          {addr.city}, {addr.state} - {addr.postalCode || addr.pincode}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="form-group sm:col-span-1">
                <label htmlFor="checkout-fullName" className="form-label form-label-required text-xs">Recipient Full Name</label>
                <input
                  id="checkout-fullName"
                  type="text"
                  placeholder="e.g. Ramesh Kumar"
                  {...register('fullName')}
                  aria-invalid={errors.fullName ? 'true' : 'false'}
                  className="form-input text-xs"
                />
                {errors.fullName && <p className="form-error">{errors.fullName.message}</p>}
              </div>

              <div className="form-group sm:col-span-1">
                <label htmlFor="checkout-phone" className="form-label form-label-required text-xs">10-Digit Mobile Number</label>
                <input
                  id="checkout-phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="e.g. 9876543210"
                  {...register('phone')}
                  aria-invalid={errors.phone ? 'true' : 'false'}
                  className="form-input text-xs"
                />
                {errors.phone && <p className="form-error">{errors.phone.message}</p>}
              </div>

              <div className="form-group sm:col-span-2">
                <label htmlFor="checkout-addressLine1" className="form-label form-label-required text-xs">Street Address / House No / Apartment</label>
                <input
                  id="checkout-addressLine1"
                  type="text"
                  placeholder="Flat No, Building, Landmark, Street"
                  {...register('addressLine1')}
                  aria-invalid={errors.addressLine1 ? 'true' : 'false'}
                  className="form-input text-xs"
                />
                {errors.addressLine1 && <p className="form-error">{errors.addressLine1.message}</p>}
              </div>

              <div className="form-group">
                <label htmlFor="checkout-city" className="form-label form-label-required text-xs">City</label>
                <input
                  id="checkout-city"
                  type="text"
                  placeholder="City"
                  {...register('city')}
                  aria-invalid={errors.city ? 'true' : 'false'}
                  className="form-input text-xs"
                />
                {errors.city && <p className="form-error">{errors.city.message}</p>}
              </div>

              <div className="form-group">
                <label htmlFor="checkout-state" className="form-label form-label-required text-xs">State</label>
                <input
                  id="checkout-state"
                  type="text"
                  placeholder="State"
                  {...register('state')}
                  aria-invalid={errors.state ? 'true' : 'false'}
                  className="form-input text-xs"
                />
                {errors.state && <p className="form-error">{errors.state.message}</p>}
              </div>

              <div className="form-group sm:col-span-2 space-y-2">
                <label htmlFor="checkout-postalCode" className="form-label form-label-required text-xs">6-Digit Postal Pincode</label>
                <input
                  id="checkout-postalCode"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="e.g. 560038"
                  {...register('postalCode', {
                    onChange: (e) => setPincodePreview(e.target.value.replace(/\D/g, '').slice(0, 6)),
                  })}
                  aria-invalid={errors.postalCode ? 'true' : 'false'}
                  className="form-input text-xs"
                />
                {errors.postalCode && <p className="form-error">{errors.postalCode.message}</p>}
                <PincodeChecker compact initialPincode={pincodePreview || defaultSavedAddress?.postalCode || ''} />
              </div>
            </div>
          </div>

          {/* Payment Method Selection */}
          <div className="card p-6 bg-[var(--color-card)] border-[var(--color-border)] space-y-4">
            <h2 className="text-sm font-bold text-[var(--color-text)] uppercase tracking-wider flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
              2. Payment Method
            </h2>

            <div className="space-y-3">
              {/* Cash on Delivery */}
              <label
                className={`card p-4 flex items-center justify-between cursor-pointer border transition-colors ${
                  paymentMethod === 'COD'
                    ? 'border-[var(--color-primary)] bg-[var(--color-bg-subtle)]'
                    : 'border-[var(--color-border)] bg-[var(--color-card)]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="paymentOption"
                    value="COD"
                    checked={paymentMethod === 'COD'}
                    onChange={() => setPaymentMethod('COD')}
                    className="accent-[var(--color-primary)] w-4 h-4"
                  />
                  <div>
                    <span className="text-xs font-bold text-[var(--color-text)] block">
                      Cash on Delivery (COD)
                    </span>
                    <span className="text-[11px] text-[var(--color-text-muted)]">
                      Pay cash or UPI upon delivery at your doorstep
                    </span>
                  </div>
                </div>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-[var(--color-primary-light)] text-[var(--color-primary)] border border-[var(--color-border)]">
                  Available
                </span>
              </label>

              {/* Online Payment (Razorpay / UPI / Cards) */}
              <label
                className={`card p-4 flex items-center justify-between cursor-pointer border transition-colors ${
                  paymentMethod === 'Razorpay'
                    ? 'border-[var(--color-primary)] bg-[var(--color-bg-subtle)]'
                    : 'border-[var(--color-border)] bg-[var(--color-card)]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="paymentOption"
                    value="Razorpay"
                    checked={paymentMethod === 'Razorpay'}
                    onChange={() => setPaymentMethod('Razorpay')}
                    className="accent-[var(--color-primary)] w-4 h-4"
                  />
                  <div>
                    <span className="text-xs font-bold text-[var(--color-text)] block">
                      Razorpay Online Payment (UPI, Credit/Debit Cards, Net Banking)
                    </span>
                    <span className="text-[11px] text-[var(--color-text-muted)]">
                      Instant verification via secure Razorpay checkout gateway
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 text-[10px] font-bold text-[var(--color-primary)] shrink-0">
                  <Lock className="w-3 h-3" /> Secure
                </div>
              </label>
            </div>
          </div>

        </div>

        {/* Right Column: Order Items Breakdown & Confirmation Trigger */}
        <div className="lg:col-span-4 card p-6 bg-[var(--color-bg-subtle)] border-[var(--color-border)] space-y-4">
          <h2 className="text-sm font-bold text-[var(--color-text)] uppercase tracking-wider pb-2 border-b border-[var(--color-border)]">
            Order Review ({cartItems.length} items)
          </h2>

          <div className="max-h-60 overflow-y-auto divide-y divide-[var(--color-border)] pr-1">
            {cartItems.map((item) => {
              const product = item.product || item;
              return (
                <div key={item._id} className="py-2.5 first:pt-0 flex items-center justify-between text-xs">
                  <div className="pr-2 min-w-0">
                    <p className="font-semibold text-[var(--color-text)] truncate">{product.title}</p>
                    <p className="text-[11px] text-[var(--color-text-subtle)]">Qty: {item.quantity || 1}</p>
                  </div>
                  <span className="font-bold text-[var(--color-text)] shrink-0">
                    ₹{((product.price || 0) * (item.quantity || 1)).toLocaleString('en-IN')}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-[var(--color-border)] space-y-1.5 text-xs text-[var(--color-text-muted)]">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="font-semibold text-[var(--color-text)]">₹{subtotal.toLocaleString('en-IN')}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-[var(--color-primary)] font-semibold">
                <span>Coupon Savings</span>
                <span>-₹{discount.toLocaleString('en-IN')}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Delivery</span>
              <span>{shipping === 0 ? <strong className="text-[var(--color-primary)]">FREE</strong> : `₹${shipping}`}</span>
            </div>
            <div className="flex justify-between text-base font-bold text-[var(--color-text)] pt-2 border-t border-[var(--color-border)]">
              <span>Total Payable</span>
              <span className="text-[var(--color-primary)]">₹{grandTotal.toLocaleString('en-IN')}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={isProcessing}
            className="btn-primary w-full py-3 text-xs flex items-center justify-center gap-2"
          >
            {isProcessing ? 'Processing Order...' : 'Review & Place Order'}
          </button>
        </div>

      </form>

      {/* Place Order Confirmation Modal */}
      <ConfirmationModal
        isOpen={isConfirmOrderModalOpen}
        title="Confirm your order booking?"
        message={`You are about to place an order for ${cartItems.length} item(s) totaling ₹${grandTotal.toLocaleString('en-IN')} via ${paymentMethod === 'COD' ? 'Cash on Delivery' : 'Online Payment'}. Confirm to complete booking.`}
        confirmLabel={paymentMethod === 'COD' ? 'Confirm & Book Order' : 'Proceed to Payment'}
        cancelLabel="Review Address"
        isDanger={false}
        isLoading={isProcessing}
        onConfirm={executeOrderPlacement}
        onCancel={() => setIsConfirmOrderModalOpen(false)}
      />
    </div>
  );
}
