import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  RotateCcw,
  RefreshCw,
  XCircle,
  ShieldCheck,
  MapPin,
  Package,
  AlertCircle,
  Clock,
} from 'lucide-react';
import toast from 'react-hot-toast';
import apiClient from '../api/axios';
import { useSeo } from '../hooks/useSeo';
import { useAuthStore } from '../store/useAuthStore';
import { useCartStore } from '../store/useCartStore';
import ConfirmationModal from '../components/ConfirmationModal';
import OrderStatusStepper from '../components/OrderStatusStepper';
import { downloadGstInvoice } from '../utils/invoiceDownload';

export default function OrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, setAuthModal } = useAuthStore();
  const { addToCart, setCartDrawerOpen } = useCartStore();

  const [order, setOrder] = useState(null);
  const [returns, setReturns] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [isCancelOpen, setIsCancelOpen] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isDownloadingInvoice, setIsDownloadingInvoice] = useState(false);

  // Return Request modal state
  const [returnTarget, setReturnTarget] = useState(null); // { subOrderNumber, productId, title }
  const [returnReason, setReturnReason] = useState('Damaged or Defective');
  const [returnNotes, setReturnNotes] = useState('');
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false);

  useSeo({
    title: order ? `Order #${order.orderId}` : 'Order Details',
    description: 'Track shipment status, cancel or request returns, reorder items, and download your GST tax invoice.',
    canonicalPath: `/orders/${id}`,
  });

  const loadOrderData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const [orderRes, returnsRes] = await Promise.all([
        apiClient.get(`/orders/${encodeURIComponent(id)}`, { silentError: true }),
        apiClient.get('/returns', { silentError: true }).catch(() => ({ data: { data: [] } })),
      ]);
      const ord = orderRes.data?.data || null;
      setOrder(ord);
      const allReturns = returnsRes.data?.data || [];
      setReturns(
        ord ? allReturns.filter((r) => r.orderId === ord.orderId) : []
      );
    } catch (err) {
      setOrder(null);
      setErrorMsg(
        err.response?.data?.message || 'Unable to load this order. Please sign in to continue.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (id && user) {
      loadOrderData();
    } else if (!user) {
      setIsLoading(false);
    }
  }, [id, user, loadOrderData]);

  const handleDownloadInvoice = async () => {
    if (!order) return;
    setIsDownloadingInvoice(true);
    await downloadGstInvoice(order.orderId);
    setIsDownloadingInvoice(false);
  };

  const handleCancelOrder = async () => {
    if (!order) return;
    setIsCancelling(true);
    try {
      const res = await apiClient.post(
        `/orders/${order._id}/cancel`,
        {},
        { silentError: true }
      );
      if (res.data?.data) {
        setOrder(res.data.data);
      } else {
        await loadOrderData();
      }
      toast.success('Order cancelled successfully.');
      setIsCancelOpen(false);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Unable to cancel this order.');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleReorder = async () => {
    if (!order || !order.items?.length) return;
    let addedCount = 0;
    for (const item of order.items) {
      const prodId = item.product?._id || item.product;
      if (!prodId) continue;
      const productPayload =
        typeof item.product === 'object'
          ? item.product
          : {
              _id: prodId,
              title: item.title,
              price: item.price,
              imageLight: item.imageLight,
            };
      const ok = await addToCart(productPayload, item.quantity || 1);
      if (ok) addedCount += 1;
    }
    if (addedCount > 0) {
      setCartDrawerOpen(false);
      navigate('/cart');
    }
  };

  const handleSubmitReturn = async (e) => {
    e.preventDefault();
    if (!order || !returnTarget) return;
    setIsSubmittingReturn(true);
    try {
      await apiClient.post(
        '/returns',
        {
          orderId: order.orderId,
          subOrderNumber: returnTarget.subOrderNumber,
          productId: returnTarget.productId,
          reason: returnReason,
          customerNotes: returnNotes,
        },
        { silentError: true }
      );
      toast.success('Return request submitted. Reverse pickup scheduled.');
      setReturnTarget(null);
      setReturnNotes('');
      await loadOrderData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to submit return request.');
    } finally {
      setIsSubmittingReturn(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto my-20 p-8 card text-center space-y-4">
        <Package className="w-10 h-10 text-[var(--color-primary)] mx-auto" aria-hidden="true" />
        <h1 className="text-xl font-bold font-heading text-[var(--color-text)]">Sign In Required</h1>
        <p className="text-xs text-[var(--color-text-muted)]">
          Sign in to view your order details, manage returns, or download GST invoices.
        </p>
        <button type="button" onClick={() => setAuthModal(true, 'login')} className="btn-primary btn-sm">
          Sign In
        </button>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 space-y-4" aria-busy="true">
        <div className="h-10 w-64 bg-[var(--color-bg-subtle)] rounded animate-pulse" />
        <div className="h-64 w-full bg-[var(--color-bg-subtle)] rounded-lg animate-pulse" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-[var(--color-error)] mx-auto" aria-hidden="true" />
        <h1 className="text-lg font-bold text-[var(--color-text)]">Order Not Found</h1>
        <p className="text-xs text-[var(--color-text-muted)]">{errorMsg || 'We could not find this order.'}</p>
        <Link to="/account" className="btn-primary btn-sm inline-flex items-center gap-1.5">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Back to My Orders
        </Link>
      </div>
    );
  }

  const canCancel = !['Delivered', 'Cancelled'].includes(order.orderStatus);
  const canRequestReturn = order.orderStatus === 'Delivered';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
        <div>
          <Link
            to="/account"
            className="text-xs font-medium text-[var(--color-primary)] hover:underline inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Back to Order History
          </Link>
          <h1 className="text-2xl font-bold font-heading text-[var(--color-text)]">
            Order #{order.orderId}
          </h1>
          <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
            Placed on{' '}
            {new Date(order.createdAt).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })}{' '}
            · Payment: {order.paymentMethod} ({order.paymentStatus})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadInvoice}
            disabled={isDownloadingInvoice}
            className="btn-secondary btn-sm inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {isDownloadingInvoice ? 'Preparing PDF...' : 'Download GST Invoice'}
          </button>

          <button
            type="button"
            onClick={handleReorder}
            className="btn-primary btn-sm inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Reorder
          </button>

          {canCancel && (
            <button
              type="button"
              onClick={() => setIsCancelOpen(true)}
              className="btn-secondary btn-sm text-[var(--color-error)] hover:border-[var(--color-error)] inline-flex items-center gap-1.5"
            >
              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Cancel Order
            </button>
          )}
        </div>
      </div>

      {/* Stepper Card */}
      <div className="card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
            Current Order Status
          </span>
          <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-[var(--color-bg-subtle)] border border-[var(--color-border)] text-[var(--color-primary)]">
            {order.orderStatus}
          </span>
        </div>

        <OrderStatusStepper status={order.orderStatus} />

        {Array.isArray(order.trackingHistory) && order.trackingHistory.length > 0 && (
          <div className="pt-3 border-t border-[var(--color-border)] space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
              Timeline Updates
            </h2>
            <div className="space-y-1.5">
              {order.trackingHistory.map((ev, idx) => (
                <div key={idx} className="text-xs flex items-start gap-2 text-[var(--color-text-muted)]">
                  <Clock className="w-3.5 h-3.5 text-[var(--color-primary)] mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <strong className="text-[var(--color-text)]">{ev.status}</strong>
                    {ev.note && ` — ${ev.note}`}
                    <span className="block text-[10px] text-[var(--color-text-subtle)]">
                      {new Date(ev.timestamp || order.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Items & Split Shipments */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="card p-5 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-[var(--color-text)] uppercase tracking-wider flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
              Shipments & Items
            </h2>

            {(order.subOrders?.length > 0 ? order.subOrders : [{ subOrderNumber: `${order.orderId}-S1`, sellerBusinessName: 'Hayroo Retail', items: order.items }]).map((so) => (
              <div key={so.subOrderNumber} className="p-4 rounded-md bg-[var(--color-bg-subtle)] border border-[var(--color-border)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-[var(--color-border)] pb-2">
                  <div>
                    <p className="font-bold text-[var(--color-text)]">{so.sellerBusinessName}</p>
                    <p className="text-[11px] font-mono text-[var(--color-text-subtle)]">
                      Sub-Order: {so.subOrderNumber} · AWB: {so.shipment?.trackingNumber || 'Pending'}
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold text-[var(--color-primary)]">
                    {so.status || order.orderStatus}
                  </span>
                </div>

                <div className="space-y-3">
                  {(so.items || []).map((item, idx) => {
                    const prodId = item.product?._id || item.product;
                    const existingReturn = returns.find(
                      (r) =>
                        r.subOrderNumber === so.subOrderNumber &&
                        String(r.productId) === String(prodId)
                    );
                    return (
                      <div key={`${prodId}-${idx}`} className="flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={item.imageLight || '/favicon.svg'}
                            alt={item.title}
                            className="w-12 h-12 object-contain rounded bg-[var(--color-card)] p-1 border border-[var(--color-border)] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-[var(--color-text)] truncate">{item.title}</p>
                            <p className="text-[11px] text-[var(--color-text-muted)]">
                              Qty: {item.quantity} × ₹{Number(item.price || 0).toLocaleString('en-IN')}
                            </p>
                            {existingReturn && (
                              <span className="inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded bg-[var(--color-card)] border border-[var(--color-primary)]/40 text-[var(--color-primary)]">
                                Return {existingReturn.status} · Reverse AWB: {existingReturn.reverseAwb}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span className="font-bold text-[var(--color-text)]">
                            ₹{Number((item.price || 0) * (item.quantity || 1)).toLocaleString('en-IN')}
                          </span>
                          {canRequestReturn && !existingReturn && prodId && (
                            <button
                              type="button"
                              onClick={() =>
                                setReturnTarget({
                                  subOrderNumber: so.subOrderNumber,
                                  productId: String(prodId),
                                  title: item.title,
                                })
                              }
                              className="text-[11px] font-semibold text-[var(--color-primary)] hover:underline inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              Request Return
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Address & Summary Sidebar */}
        <div className="space-y-4">
          <div className="card p-5 space-y-2 text-xs">
            <h2 className="font-bold text-[var(--color-text)] uppercase tracking-wider flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
              Delivery Address
            </h2>
            <p className="font-semibold text-[var(--color-text)]">{order.shippingAddress?.fullName}</p>
            <p className="text-[var(--color-text-muted)]">
              {order.shippingAddress?.addressLine1 || order.shippingAddress?.street}
            </p>
            <p className="text-[var(--color-text-muted)]">
              {order.shippingAddress?.city}, {order.shippingAddress?.state} -{' '}
              {order.shippingAddress?.postalCode || order.shippingAddress?.pincode}
            </p>
            <p className="text-[var(--color-text-muted)]">Phone: {order.shippingAddress?.phone}</p>
          </div>

          <div className="card p-5 space-y-2 text-xs">
            <h2 className="font-bold text-[var(--color-text)] uppercase tracking-wider pb-2 border-b border-[var(--color-border)]">
              Payment Summary
            </h2>
            <div className="flex justify-between text-[var(--color-text-muted)]">
              <span>Subtotal</span>
              <span>₹{Number(order.subtotal || 0).toLocaleString('en-IN')}</span>
            </div>
            {Number(order.discountAmount || 0) > 0 && (
              <div className="flex justify-between text-[var(--color-primary)] font-semibold">
                <span>Discount</span>
                <span>-₹{Number(order.discountAmount).toLocaleString('en-IN')}</span>
              </div>
            )}
            <div className="flex justify-between text-[var(--color-text-muted)]">
              <span>Shipping Fee</span>
              <span>
                {Number(order.shippingFee || 0) === 0
                  ? 'FREE'
                  : `₹${Number(order.shippingFee).toLocaleString('en-IN')}`}
              </span>
            </div>
            <div className="flex justify-between text-[var(--color-text-muted)]">
              <span>Included GST (18%)</span>
              <span>₹{Number(order.taxAmount || 0).toLocaleString('en-IN')}</span>
            </div>
            <div className="flex justify-between text-sm font-bold text-[var(--color-text)] pt-2 border-t border-[var(--color-border)]">
              <span>Grand Total</span>
              <span className="text-[var(--color-primary)]">
                ₹{Number(order.grandTotal || 0).toLocaleString('en-IN')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Cancel Order Confirmation */}
      <ConfirmationModal
        isOpen={isCancelOpen}
        title={`Cancel Order #${order.orderId}?`}
        message="This will cancel your order, release reserved inventory, and initiate a refund if payment was already completed."
        confirmLabel="Yes, Cancel Order"
        cancelLabel="Keep Order"
        isDanger
        isLoading={isCancelling}
        onConfirm={handleCancelOrder}
        onCancel={() => setIsCancelOpen(false)}
      />

      {/* Request Return Modal */}
      {returnTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="return-modal-title"
        >
          <form
            onSubmit={handleSubmitReturn}
            className="card w-full max-w-md p-6 bg-[var(--color-card)] space-y-4"
          >
            <h2 id="return-modal-title" className="text-base font-bold text-[var(--color-text)]">
              Request Return for {returnTarget.title}
            </h2>
            <div className="space-y-1">
              <label htmlFor="return-reason" className="text-xs font-bold text-[var(--color-text-muted)]">
                Return Reason
              </label>
              <select
                id="return-reason"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="form-input text-xs"
              >
                <option value="Damaged or Defective">Damaged or Defective</option>
                <option value="Wrong Item Delivered">Wrong Item Delivered</option>
                <option value="Missing Accessories">Missing Accessories</option>
                <option value="No Longer Needed">No Longer Needed</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="return-notes" className="text-xs font-bold text-[var(--color-text-muted)]">
                Additional Notes (Optional)
              </label>
              <textarea
                id="return-notes"
                rows={3}
                value={returnNotes}
                onChange={(e) => setReturnNotes(e.target.value)}
                placeholder="Describe the issue briefly..."
                className="form-input text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="btn-secondary btn-sm"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={isSubmittingReturn}
                className="btn-primary btn-sm"
              >
                {isSubmittingReturn ? 'Submitting...' : 'Submit Return Request'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
