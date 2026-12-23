import React, { useState } from 'react';
import { Mail, CheckCircle2 } from 'lucide-react';
import { subscribeNewsletter } from '../services/newsApi';
import { useToast } from '../context/ToastContext';

export function NewsletterSection() {
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('loading');
    try {
      const res = await subscribeNewsletter(email);
      setStatus('success');
      setMessage(res.message);
      setEmail('');
      showToast(res.message, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Subscription failed.';
      setStatus('error');
      setMessage(msg);
      showToast(msg, 'error');
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-6 sm:p-8">
      <div className="mx-auto flex max-w-4xl flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="max-w-lg">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
            <Mail className="h-4 w-4" />
            TechSphere Daily Briefing
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]">
            Global technology intelligence, delivered to your inbox.
          </h2>
          <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
            Curated AI editorial reports from trusted global publishers, with direct links to
            original reporting.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full md:max-w-sm">
          {status === 'success' ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{message}</span>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={status === 'loading'}
                className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400 transition-colors"
              >
                {status === 'loading' ? 'Joining...' : 'Subscribe'}
              </button>
            </div>
          )}
          {status === 'error' && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400">{message}</p>
          )}
        </form>
      </div>
    </section>
  );
}
