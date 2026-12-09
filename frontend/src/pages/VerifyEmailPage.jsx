import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import apiClient from '../api/axios';
import { useSeo } from '../hooks/useSeo';

export default function VerifyEmailPage() {
  useSeo({
    title: 'Verify Email',
    description: 'Verify your email address on Hayroo Marketplace.',
    canonicalPath: '/verify-email',
  });

  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [status, setStatus] = useState(token ? 'verifying' : 'error');
  const [message, setMessage] = useState(token ? 'Verifying your email address...' : 'Missing verification token.');

  useEffect(() => {
    if (!token) return;
    let active = true;
    apiClient
      .post('/auth/verify-email', { token }, { silentError: true })
      .then((res) => {
        if (active) {
          setStatus('success');
          setMessage(res.data?.message || 'Email verified successfully!');
        }
      })
      .catch((err) => {
        if (active) {
          setStatus('error');
          setMessage(err.response?.data?.message || 'Verification link is invalid or expired.');
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="card p-6 sm:p-8 bg-[var(--color-card)] border-[var(--color-border)] text-center space-y-4">
        <div className="flex justify-center">
          {status === 'success' ? (
            <CheckCircle2 className="w-10 h-10 text-[var(--color-success)]" />
          ) : (
            <AlertCircle className="w-10 h-10 text-[var(--color-primary)]" />
          )}
        </div>
        <h1 className="text-lg font-bold text-[var(--color-text)]">Email Verification</h1>
        <p className="text-xs text-[var(--color-text-muted)]">{message}</p>
        <div className="pt-2">
          <Link to="/" className="btn-primary btn-sm">Go to Home</Link>
        </div>
      </div>
    </div>
  );
}
