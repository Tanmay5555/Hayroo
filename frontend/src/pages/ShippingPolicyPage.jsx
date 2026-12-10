import React from 'react';
import { Link } from 'react-router-dom';
import { Truck, MapPin, PackageCheck, ShieldAlert } from 'lucide-react';
import { useSeo } from '../hooks/useSeo';
import { FREE_SHIPPING_THRESHOLD, STANDARD_SHIPPING_FEE } from '../config/commerceConstants';

export default function ShippingPolicyPage() {
  useSeo({
    title: 'Shipping & Delivery Policy | Hayroo',
    description: `Free shipping on qualifying orders over ₹${FREE_SHIPPING_THRESHOLD}, pan-India delivery windows, pincode serviceability, and OTP-verified handoff.`,
    canonicalPath: '/shipping-policy',
  });

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="space-y-2 border-b border-[var(--color-border)] pb-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
          Logistics & Fulfillment
        </p>
        <h1 className="text-3xl font-bold font-heading text-[var(--color-text)]">
          Shipping & Delivery Policy
        </h1>
        <p className="text-xs text-[var(--color-text-muted)]">
          Last updated: December 2026 · Pan-India insured courier dispatch across 18,000+ postal pincodes.
        </p>
      </div>

      <div className="space-y-6 text-xs sm:text-sm text-[var(--color-text-muted)] leading-relaxed">
        <section className="card p-5 space-y-2">
          <h2 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <Truck className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
            1. Shipping Fees & Free Delivery Threshold
          </h2>
          <p>
            Orders of <strong>₹{FREE_SHIPPING_THRESHOLD.toLocaleString('en-IN')}</strong> or more qualify for{' '}
            <strong>Free Standard Express Shipping</strong> per vendor shipment. Shipments below ₹{FREE_SHIPPING_THRESHOLD.toLocaleString('en-IN')} carry a flat courier charge of ₹{STANDARD_SHIPPING_FEE}.
          </p>
        </section>

        <section className="card p-5 space-y-2">
          <h2 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
            2. Delivery Windows by Region
          </h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Bengaluru Metro Hub:</strong> 1 to 2 business days after dispatch.
            </li>
            <li>
              <strong>Major Metro Circles (Delhi NCR, Mumbai, Hyderabad, Chennai, Pune, Kolkata, Ahmedabad):</strong> 2 to 3 business days.
            </li>
            <li>
              <strong>Rest of India & Regional Circles:</strong> 3 to 5 business days (5 to 7 business days for Northeast & Island territories).
            </li>
          </ul>
          <p className="pt-1">
            You can check exact serviceability and COD eligibility for any 6-digit Indian pincode directly on product pages and at checkout.
          </p>
        </section>

        <section className="card p-5 space-y-2">
          <h2 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
            3. Multi-Vendor Split Shipments & Doorstep OTP
          </h2>
          <p>
            When your cart contains items from multiple independent Hayroo sellers, each seller dispatches a tracked sub-order with its own AWB number. For security against parcel misdelivery, couriers verify your 4-digit delivery OTP at the doorstep before completing delivery.
          </p>
        </section>

        <section className="card p-5 bg-[var(--color-bg-subtle)] flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
          <p className="text-xs">
            If your package arrives tampered or delayed beyond its delivery window, please{' '}
            <Link to="/contact" className="text-[var(--color-primary)] font-semibold underline">
              contact support
            </Link>{' '}
            with your order reference ID before sharing your delivery OTP.
          </p>
        </section>
      </div>
    </div>
  );
}
