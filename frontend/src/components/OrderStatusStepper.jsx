import React from 'react';
import { Truck, XCircle } from 'lucide-react';

const ORDER_STEPS = [
  'Order Placed',
  'Processing',
  'In Transit',
  'Out for Delivery',
  'Delivered',
];

const LEGACY_STATUS_MAP = {
  Placed: 'Order Placed',
  Confirmed: 'Processing',
  Dispatched: 'In Transit',
};

export default function OrderStatusStepper({ status }) {
  const normalizedStatus = LEGACY_STATUS_MAP[status] || status || 'Order Placed';

  if (normalizedStatus === 'Cancelled') {
    return (
      <div className="p-3 rounded-md bg-[var(--color-error-bg)] border border-[var(--color-error)]/30 flex items-center gap-2 text-xs text-[var(--color-error)]">
        <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="font-bold">Order Cancelled</span>
        <span className="text-[11px] opacity-90">— Inventory released & refund processed if applicable.</span>
      </div>
    );
  }

  const activeIndex = Math.max(0, ORDER_STEPS.indexOf(normalizedStatus));

  return (
    <div className="pt-2">
      <p className="text-xs font-bold text-[var(--color-text)] mb-3 flex items-center gap-1.5">
        <Truck className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />
        Shipment Progress
      </p>
      <div className="grid grid-cols-5 gap-2 text-center text-[10px]">
        {ORDER_STEPS.map((step, sIdx) => {
          const isDone = sIdx <= activeIndex;
          return (
            <div key={step} className="space-y-1">
              <div
                className={`h-1.5 rounded-sm transition-colors ${
                  isDone ? 'bg-[var(--color-primary)]' : 'bg-[var(--color-border)]'
                }`}
              />
              <span
                className={`block leading-tight ${
                  isDone ? 'font-bold text-[var(--color-primary)]' : 'text-[var(--color-text-subtle)]'
                }`}
              >
                {step}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
