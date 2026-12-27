import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { SeoHead } from '../components/SeoHead';

function GoogleLogoSvg() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const {
    isConfigured,
    loginUnified,
    registerWithEmail,
    loginWithGoogle,
    sendPasswordReset,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      if (mode === 'forgot') {
        await sendPasswordReset(identifier.trim());
        showToast('Password reset email sent. Check your inbox.', 'success');
        setMode('login');
        return;
      }

      if (mode === 'register') {
        await registerWithEmail(identifier.trim(), password, displayName.trim());
        showToast('Account created successfully. Welcome to TechSphere!', 'success');
        navigate('/');
        return;
      }

      const role = await loginUnified(identifier, password, rememberMe);
      showToast(
        role === 'admin' ? 'Signed in as TechSphere Administrator.' : 'Signed in successfully.',
        'success'
      );
      navigate(role === 'admin' ? '/admin' : '/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    try {
      const role = await loginWithGoogle();
      showToast(
        role === 'admin' ? 'Signed in as TechSphere Administrator.' : 'Signed in with Google.',
        'success'
      );
      navigate(role === 'admin' ? '/admin' : '/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(msg);
      showToast(msg, 'error');
    }
  };

  return (
    <main className="mx-auto max-w-md px-4 py-12">
      <SeoHead
        title="Sign In"
        description="Sign in to TechSphere to access your bookmarks, reading history, and account."
        canonicalPath="/login"
      />

      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-6 sm:p-8 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950">
            {mode === 'forgot' ? <Lock className="h-5 w-5" /> : <UserIcon className="h-5 w-5" />}
          </div>
          <h1 className="mt-3 text-xl font-extrabold text-[var(--text-primary)]">
            {mode === 'login'
              ? 'Sign in to TechSphere'
              : mode === 'register'
                ? 'Create TechSphere Account'
                : 'Reset Password'}
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {mode === 'forgot'
              ? 'Enter your account email to receive a password reset link.'
              : 'Access your bookmarks, reading history, and personalized tech feed.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Full Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Jane Doe"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2 text-sm text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              {mode === 'login' ? 'Email or Username' : 'Email Address'}
            </label>
            <input
              type={mode === 'login' ? 'text' : 'email'}
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={mode === 'login' ? 'you@company.com or username' : 'you@company.com'}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2 text-sm text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-2 ps-3.5 pe-10 text-sm text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute end-2.5 top-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

          {mode === 'login' && (
            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-[var(--border-subtle)]"
                />
                Remember me
              </label>
              <button
                type="button"
                onClick={() => setMode('forgot')}
                className="font-medium text-sky-700 hover:underline dark:text-sky-400"
              >
                Forgot password?
              </button>
            </div>
          )}

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950 transition-colors"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'login'
                ? 'Login'
                : mode === 'register'
                  ? 'Create Account'
                  : 'Send Reset Link'}
          </button>
        </form>

        {mode !== 'forgot' && (
          <>
            <div className="my-4 flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
              <span>OR</span>
              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
            >
              <GoogleLogoSvg />
              <span>Continue with Google</span>
            </button>
            {!isConfigured && (
              <p className="mt-2 text-center text-[11px] text-amber-700 dark:text-amber-400">
                Google Sign-In requires Firebase config in <code>.env</code> (<code>VITE_FIREBASE_API_KEY</code> &amp; <code>VITE_FIREBASE_PROJECT_ID</code>).
              </p>
            )}
          </>
        )}

        <div className="mt-5 text-center text-xs text-[var(--text-secondary)]">
          {mode === 'login' ? (
            <button
              type="button"
              onClick={() => {
                setError('');
                setMode('register');
              }}
              className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
            >
              Don&apos;t have an account? Create Account
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setError('');
                setMode('login');
              }}
              className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
            >
              Back to Sign In
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
