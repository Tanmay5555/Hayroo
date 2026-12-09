import React, { useState, useEffect } from 'react';
import { MapPin, Truck, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import apiClient from '../api/axios';
import { FREE_SHIPPING_THRESHOLD } from '../config/commerceConstants';

const PINCODE_REGEX = /^[1-9][0-9]{5}$/;

export default function PincodeChecker({ initialPincode = '', onResult, compact = false }) {
  const [pincode, setPincode] = useState(initialPincode);
  const [isChecking, setIsChecking] = useState(false);
  const [result, setResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (initialPincode && PINCODE_REGEX.test(initialPincode)) {
      setPincode(initialPincode);
    }
  }, [initialPincode]);

  const handleCheck = async (e) => {
    if (e) e.preventDefault();
    const cleaned = String(pincode || '').trim();
    if (!PINCODE_REGEX.test(cleaned)) {
      setErrorMsg('Enter a valid 6-digit Indian pincode (e.g. 560038).');
      setResult(null);
      if (onResult) onResult(null);
      return;
    }

    setIsChecking(true);
    setErrorMsg('');
    try {
      const res = await apiClient.get(`/serviceability?pincode=${encodeURIComponent(cleaned)}`, {
        silentError: true,
      });
      const data = res.data?.data || null;
      setResult(data);
      if (onResult) onResult(data);
    } catch (err) {
      const msg = err.response?.data?.message || 'Unable to verify serviceability right now.';
      setErrorMsg(msg);
      setResult(null);
      if (onResult) onResult(null);
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className={`${compact ? 'p-3' : 'p-4'} rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] space-y-2.5`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[var(--color-text)] flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[var(--color-primary)]" aria-hidden="true" />
          Check Delivery Availability
        </span>
        <span className="text-[10px] text-[var(--color-text-subtle)]">
          Free shipping over ₹{FREE_SHIPPING_THRESHOLD.toLocaleString('en-IN')}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={pincode}
          onChange={(e) => {
            const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
            setPincode(digitsOnly);
            if (errorMsg) setErrorMsg('');
          }}
          placeholder="Enter 6-digit pincode"
          aria-label="Enter 6-digit delivery pincode"
          className="form-input text-xs flex-1 py-1.5"
        />
        <button
          type="button"
          onClick={handleCheck}
          disabled={isChecking}
          className="btn-secondary btn-sm shrink-0 inline-flex items-center gap-1.5"
        >
          {isChecking && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
          Check
        </button>
      </div>

      {errorMsg && (
        <p className="text-[11px] text-[var(--color-error)] flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {errorMsg}
        </p>
      )}

      {result && result.serviceable && (
        <div className="text-[11px] text-[var(--color-text-muted)] space-y-1 pt-0.5">
          <p className="text-[var(--color-success)] font-semibold flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Delivery available to {result.pincode} ({result.region})
          </p>
          <p className="flex items-center gap-1.5">
            <Truck className="w-3.5 h-3.5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
            Estimated Delivery: <strong className="text-[var(--color-text)]">{result.estimatedDays}</strong> ·{' '}
            {result.codAvailable ? 'Cash on Delivery available' : 'Prepaid only'}
          </p>
        </div>
      )}

      {result && !result.serviceable && (
        <p className="text-[11px] text-[var(--color-warning)] flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Sorry, courier delivery is currently unavailable for pincode {result.pincode}.
        </p>
      )}
    </div>
  );
}
