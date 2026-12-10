import React from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, ShieldCheck, Clock, AlertCircle } from 'lucide-react';
import { useSeo } from '../hooks/useSeo';

export default function RefundPolicyPage() {
  useSeo({
    title: 'Return & Refund Policy | Hayroo',
    description: 'Review Hayroo’s 30-day return window, reverse courier pickup, and refund timelines for Razorpay and Cash on Delivery orders.',
    canonicalPath: '/refund-policy',
  });

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div className="space-y-2 border-b border-[var(--color-border)] pb-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
          Buyer Protection
        </p>
        <h1 className="text-3xl font-bold font-heading text-[var(--color-text)]">
          Returns & Refund Policy
        </h1>
        <p className="text-xs text-[var(--color-text-muted)]">
          Last updated: December 2026 · Applicable to all orders fulfilled via Hayroo Marketplace.
        </p>
      </div>

      <div className="space-y-6 text-xs sm:text-sm text-[var(--color-text-muted)] leading-relaxed">
        <section className="card p-5 space-y-2">
          <h2 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
            1. Return Eligibility & 30-Day Window
          </h2>
          <p>
            You may initiate a return or replacement request from your{' '}
            <Link to="/account" className="text-[var(--color-primary)] font-semibold underline">
              Order History
            </Link>{' '}
            within 30 days of delivery. Returned products must be unused, unblemished, and include original packaging, serial stickers, manuals, and accessories.
          </p>
        </section>

        <section className="card p-5 space-y-2">
          <h2 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
            2. Refund Timelines & Method
          </h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Prepaid Orders (UPI, Cards, Net Banking):</strong> Refunds are issued directly back to the original payment method via Razorpay within 3 to 5 business days of quality inspection at pickup or seller hub.
            </li>
            <li>
              <strong>Cash on Delivery (COD):</strong> Refunds are credited via IMPS/UPI bank transfer within 5 to 7 business days once bank details are confirmed.
            </li>
            <li>
              <strong>Cancelled Orders:</strong> Prepaid orders cancelled before dispatch are refunded automatically with full inventory release.
            </li>
          </ul>
        </section>

        <section className="card p-5 space-y-2">
          <h2 className="text-base font-bold text-[var(--color-text)] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
            3. Non-Returnable Categories
          </h2>
          <p>
            For hygiene and software licensing reasons, unsealed in-ear earphones, opened personal care consumables, digital software keys, and applied screen protectors cannot be returned unless damaged or defective upon delivery.
          </p>
        </section>

        <section className="card p-5 bg-[var(--color-bg-subtle)] flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
          <p className="text-xs">
            Every return automatically places the corresponding vendor sub-order escrow payout on hold until your refund or replacement is finalized. Need help?{' '}
            <Link to="/contact" className="text-[var(--color-primary)] font-semibold underline">
              Open a Support Ticket
            </Link>.
          </p>
        </section>
      </div>
    </div>
  );
}
