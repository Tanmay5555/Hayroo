import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, ArrowLeft, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import apiClient from '../api/axios';
import { useSeo } from '../hooks/useSeo';

export default function ForgotPasswordPage() {
  useSeo({
    title: 'Forgot Password',
    description: 'Reset your Hayroo account password securely via email verification link.',
    canonicalPath: '/forgot-password',
  });

  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !email.includes('@')) {
      toast.error('Please enter a valid email address');
      return;
    }

    setIsSubmitting(true);
    try {
      await apiClient.post('/auth/forgot-password', { email: email.trim() });
      setSubmitted(true);
      toast.success('Check your inbox for password reset instructions');
    } catch {
      // axios interceptor handles error reporting
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="card p-6 sm:p-8 bg-[var(--color-card)] border-[var(--color-border)] space-y-5">
        <div>
          <h1 className="text-xl font-bold font-heading text-[var(--color-text)]">Forgot Password</h1>
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            Enter your account email address and we will send you a single-use password reset link.
          </p>
        </div>

        {submitted ? (
          <div className="p-4 rounded bg-[var(--color-success-bg)] border border-[var(--color-border)] space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[var(--color-success)]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Reset Link Dispatched
            </div>
            <p className="text-[var(--color-text-muted)]">
              If an account exists for <strong>{email}</strong>, a password reset link (valid for 30 minutes) has been sent.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="forgot-email" className="form-label">Email Address</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[var(--color-text-subtle)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="forgot-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@domain.com"
                  required
                  className="form-input pl-10"
                />
              </div>
            </div>
            <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
              {isSubmitting ? 'Sending Link...' : 'Send Reset Link'}
            </button>
          </form>
        )}

        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-[var(--color-primary)] hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> Return to Storefront
        </Link>
      </div>
    </div>
  );
}
