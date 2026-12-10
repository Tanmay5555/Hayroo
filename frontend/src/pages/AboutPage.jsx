import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Truck, Split, Award, ArrowRight } from 'lucide-react';
import { useSeo } from '../hooks/useSeo';

export default function AboutPage() {
  useSeo({
    title: 'About Hayroo | Multi-Vendor Electronics & Home Essentials',
    description: 'Learn how Hayroo connects verified brands and regional distributors under unified checkout, T+7 escrow protection, and GST-compliant invoicing.',
    canonicalPath: '/about',
  });

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <section className="space-y-4 border-b border-[var(--color-border)] pb-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
          About Hayroo
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold font-heading text-[var(--color-text)] max-w-2xl">
          Dependable everyday technology and home essentials, backed by buyer escrow.
        </h1>
        <p className="text-sm text-[var(--color-text-muted)] max-w-3xl leading-relaxed">
          Headquartered in Bengaluru, Hayroo brings together authorized electronics distributors, curated lifestyle labels, and daily household essentials into a single checkout experience. Every seller undergoes KYC and GST verification before listing on the storefront.
        </p>
      </section>

      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {[
          {
            icon: ShieldCheck,
            title: 'T+7 Escrow Protection',
            desc: 'Order payments are held safely for 7 days post-delivery before vendor settlement.',
          },
          {
            icon: Split,
            title: 'Unified Multi-Vendor Cart',
            desc: 'Shop across multiple independent sellers in one checkout with itemized tracking.',
          },
          {
            icon: Truck,
            title: 'OTP-Verified Delivery',
            desc: 'Pan-India courier dispatch with live tracking IDs and secure doorstep OTP sign-off.',
          },
          {
            icon: Award,
            title: 'GST Tax Invoices',
            desc: 'Download itemized CGST/SGST and IGST compliant invoices with HSN and GSTIN details.',
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.title} className="card p-5 space-y-2.5 bg-[var(--color-card)]">
              <div className="w-9 h-9 rounded-md bg-[var(--color-bg-subtle)] text-[var(--color-primary)] flex items-center justify-center">
                <Icon className="w-4 h-4" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-bold text-[var(--color-text)]">{item.title}</h2>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">{item.desc}</p>
            </div>
          );
        })}
      </section>

      <section className="card p-6 sm:p-8 bg-[var(--color-bg-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[var(--color-text)]">Have questions or bulk inquiries?</h2>
          <p className="text-xs text-[var(--color-text-muted)]">
            Reach our Bengaluru customer care desk Monday through Saturday, 9:00 AM to 7:00 PM IST.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 shrink-0">
          <Link to="/contact" className="btn-secondary btn-sm">
            Contact Support
          </Link>
          <Link to="/products" className="btn-primary btn-sm inline-flex items-center gap-1.5">
            Explore Catalog <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}
