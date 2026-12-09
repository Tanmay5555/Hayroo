import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { CheckCircle2, Clock, Printer, Download, ShieldCheck, AlertCircle } from 'lucide-react';
import apiClient from '../api/axios';
import { useSeo } from '../hooks/useSeo';
import { downloadGstInvoice } from '../utils/invoiceDownload';

export default function OrderConfirmationPage() {
  const { orderId } = useParams();
  const location = useLocation();
  const initialOrder = location.state?.order || null;

  const [order, setOrder] = useState(initialOrder);
  const [isLoading, setIsLoading] = useState(!initialOrder);
  const [errorMsg, setErrorMsg] = useState('');

  useSeo({
    title: order ? `Order #${order.orderId} Confirmed` : 'Order Confirmation',
    description: 'View your verified Hayroo order confirmation, itemized breakdown, and split vendor shipments.',
    canonicalPath: `/order-confirmation/${orderId}`,
  });

  useEffect(() => {
    let active = true;
    const fetchOrder = async () => {
      try {
        const res = await apiClient.get(`/orders/${orderId}`, { silentError: true });
        if (active && res.data?.data) {
          setOrder(res.data.data);
          setErrorMsg('');
        }
      } catch (err) {
        if (active && !initialOrder) {
          setErrorMsg(err.response?.data?.message || 'Unable to load order details. Please sign in to view this order.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    if (orderId) fetchOrder();
    return () => {
      active = false;
    };
  }, [orderId, initialOrder]);

  if (isLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm text-[var(--color-text-muted)]">
        Loading order confirmation...
      </div>
    );
  }

  if (!order) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-[var(--color-danger-bg)] text-[var(--color-danger)] flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-bold text-[var(--color-text)]">Order Confirmation Unavailable</h1>
        <p className="text-xs text-[var(--color-text-muted)]">{errorMsg || 'Order record could not be located.'}</p>
        <div className="flex justify-center gap-3 pt-2">
          <Link to="/account" className="btn-primary btn-sm">Go to My Orders</Link>
          <Link to="/products" className="btn-secondary btn-sm">Continue Shopping</Link>
        </div>
      </div>
    );
  }

  const subtotal = Number(order.subtotal || 0);
  const discount = Number(order.discountAmount || 0);
  const shipping = Number(order.shippingFee || 0);
  const tax = Number(order.taxAmount || 0);
  const grandTotal = Number(order.grandTotal || 0);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8 print:p-0 print:m-0">
      <div className="card p-6 sm:p-8 bg-[var(--color-card)] border-[var(--color-border)] space-y-6 print:border-none print:shadow-none">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border)] pb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-[var(--color-primary)] text-[var(--color-primary-text)] flex items-center justify-center font-bold text-lg shrink-0 print:border">
              H
            </div>
            <div>
              <h1 className="text-xl font-bold font-heading text-[var(--color-text)]">
                Hayroo Order Invoice
              </h1>
              <p className="text-xs text-[var(--color-text-muted)]">
                Order ID: <span className="font-mono font-bold text-[var(--color-text)]">#{order.orderId}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-left sm:text-right print:hidden">
            <button
              type="button"
              onClick={() => downloadGstInvoice(order.orderId)}
              className="btn-primary btn-sm inline-flex items-center gap-1.5"
              title="Download GST Invoice PDF"
            >
              <Download className="w-4 h-4" /> Download GST Invoice
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="btn-secondary btn-sm inline-flex items-center gap-1.5"
              title="Print Invoice / Summary"
            >
              <Printer className="w-4 h-4" /> Print Invoice
            </button>
          </div>
        </div>

        <div className="p-4 rounded-md bg-[var(--color-success-bg)] border border-[var(--color-border)] flex items-center gap-3 print:bg-white print:border-gray-300">
          <CheckCircle2 className="w-5 h-5 text-[var(--color-success)] shrink-0" aria-hidden="true" />
          <div className="text-xs">
            <h2 className="font-bold text-[var(--color-text)] text-sm">
              Thank you! Your order is confirmed.
            </h2>
            <p className="text-[var(--color-text-muted)]">
              Status: <strong>{order.orderStatus}</strong> · Payment: <strong>{order.paymentMethod} ({order.paymentStatus})</strong>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs text-[var(--color-text-muted)]">
          <div className="space-y-1">
            <span className="font-bold text-[var(--color-text)] block uppercase tracking-wider text-[11px]">
              Deliver To:
            </span>
            <p className="font-medium text-[var(--color-text)]">{order.shippingAddress?.fullName}</p>
            <p>{order.shippingAddress?.addressLine1 || order.shippingAddress?.street}</p>
            <p>
              {order.shippingAddress?.city}, {order.shippingAddress?.state} -{' '}
              {order.shippingAddress?.postalCode || order.shippingAddress?.pincode}
            </p>
            <p>Phone: {order.shippingAddress?.phone}</p>
          </div>

          <div className="space-y-1 sm:text-right">
            <span className="font-bold text-[var(--color-text)] block uppercase tracking-wider text-[11px]">
              Payment & Delivery Status:
            </span>
            <p>Method: <strong className="text-[var(--color-text)]">{order.paymentMethod}</strong></p>
            <p>
              Status:{' '}
              <span className="text-[var(--color-primary)] font-semibold">
                {order.paymentStatus}
              </span>
            </p>
            <p className="text-[11px] flex items-center sm:justify-end gap-1 pt-1 text-[var(--color-primary)]">
              <Clock className="w-3.5 h-3.5" /> Estimated Delivery: 3-5 Business Days
            </p>
          </div>
        </div>

        <div className="border-t border-[var(--color-border)] pt-4 space-y-3">
          <h3 className="text-xs font-bold text-[var(--color-text)] uppercase tracking-wider">Order Items</h3>
          <div className="divide-y divide-[var(--color-border)]">
            {order.items?.map((item, idx) => (
              <div key={idx} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-[var(--color-text)]">{item.title}</p>
                  <p className="text-[11px] text-[var(--color-text-subtle)]">
                    Qty: {item.quantity} × ₹{Number(item.price || 0).toLocaleString('en-IN')}
                  </p>
                </div>
                <span className="font-semibold text-[var(--color-text)]">
                  ₹{Number((item.price || 0) * (item.quantity || 1)).toLocaleString('en-IN')}
                </span>
              </div>
            ))}
          </div>
        </div>

        {order.subOrders && order.subOrders.length > 0 && (
          <div className="border-t border-[var(--color-border)] pt-4 space-y-3">
            <h3 className="text-xs font-bold text-[var(--color-text)] uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[var(--color-primary)]" /> Split Vendor Shipments (T+7 Escrow Protected)
            </h3>
            <div className="space-y-2">
              {order.subOrders.map((so, idx) => (
                <div key={so.subOrderNumber || idx} className="p-3 bg-[var(--color-bg-subtle)] rounded border border-[var(--color-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-[var(--color-text)]">{so.sellerBusinessName}</p>
                    <p className="text-[10px] text-[var(--color-text-muted)] font-mono">
                      Sub-Order: {so.subOrderNumber} · Tax Type: {so.taxType || 'IGST'}
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="font-semibold text-[var(--color-text)]">
                      ₹{Number(so.subtotal || 0).toLocaleString('en-IN')}
                    </span>
                    <p className="text-[10px] text-[var(--color-text-subtle)] mt-0.5 font-mono">
                      AWB: {so.shipment?.trackingNumber || 'Pending Label'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-[var(--color-border)] space-y-1.5 text-xs text-[var(--color-text-muted)] text-right">
          <div>Subtotal: ₹{subtotal.toLocaleString('en-IN')}</div>
          {discount > 0 && (
            <div className="text-[var(--color-primary)] font-semibold">
              Discount: -₹{discount.toLocaleString('en-IN')}
            </div>
          )}
          <div>Shipping: {shipping === 0 ? 'FREE' : `₹${shipping.toLocaleString('en-IN')}`}</div>
          <div>Included GST (18%): ₹{tax.toLocaleString('en-IN')}</div>
          <div className="text-base font-bold text-[var(--color-text)] pt-1">
            Grand Total: <span className="text-[var(--color-primary)]">₹{grandTotal.toLocaleString('en-IN')}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4 print:hidden">
        <Link to={`/orders/${order.orderId}`} className="btn-primary btn-sm">
          Manage Order & Tracking
        </Link>
        <Link to="/account" className="btn-secondary btn-sm">
          View All Orders
        </Link>
        <Link to="/products" className="btn-secondary btn-sm">
          Continue Shopping
        </Link>
      </div>
    </div>
  );
}
