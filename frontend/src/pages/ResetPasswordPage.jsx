import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Lock, CheckCircle2, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import apiClient from '../api/axios';
import { useAuthStore } from '../store/useAuthStore';
import { useSeo } from '../hooks/useSeo';

export default function ResetPasswordPage() {
  useSeo({
    title: 'Reset Password',
    description: 'Set a new secure password for your Hayroo Marketplace account.',
    canonicalPath: '/reset-password',
  });

  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { setAuthModal } = useAuthStore();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDone, setIsDone] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!token) {
      toast.error('Reset token is missing from URL');
      return;
    }
    if (password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (password !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    setIsSubmitting(true);
    try {
      await apiClient.post('/auth/reset-password', { token, password });
      setIsDone(true);
      toast.success('Password updated successfully');
    } catch {
      // handled by interceptor
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="card p-6 sm:p-8 bg-[var(--color-card)] border-[var(--color-border)] space-y-5">
        <div>
          <h1 className="text-xl font-bold font-heading text-[var(--color-text)]">Set New Password</h1>
          <p className="text-xs text-[var(--color-text-muted)] mt-1">
            Choose a strong password of at least 8 characters.
          </p>
        </div>

        {!token ? (
          <div className="p-4 rounded bg-[var(--color-danger-bg)] text-[var(--color-danger)] text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            Missing reset token. Please request a fresh password reset link.
          </div>
        ) : isDone ? (
          <div className="space-y-4">
            <div className="p-4 rounded bg-[var(--color-success-bg)] border border-[var(--color-border)] text-xs flex items-center gap-2 text-[var(--color-success)] font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Your password has been updated.
            </div>
            <button
              type="button"
              onClick={() => setAuthModal(true, 'login')}
              className="btn-primary w-full"
            >
              Sign In With New Password
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reset-password" className="form-label">New Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--color-text-subtle)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="reset-password"
                  type="password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  required
                  className="form-input pl-10"
                />
              </div>
            </div>

            <div>
              <label htmlFor="reset-confirm-password" className="form-label">Confirm Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--color-text-subtle)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="reset-confirm-password"
                  type="password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat new password"
                  required
                  className="form-input pl-10"
                />
              </div>
            </div>

            <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
              {isSubmitting ? 'Updating...' : 'Reset Password'}
            </button>
          </form>
        )}

        <Link to="/forgot-password" className="text-xs text-[var(--color-primary)] hover:underline inline-block">
          Request another reset link
        </Link>
      </div>
    </div>
  );
}
