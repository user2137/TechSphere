import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, History, LogOut, Settings } from 'lucide-react';
import { Article } from '@techsphere/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchBookmarkedArticles, updateUserPreferences } from '../services/newsApi';
import { NewsCard } from '../components/NewsCard';
import { SeoHead } from '../components/SeoHead';
import { LoginPage } from './LoginPage';

export function BookmarksPage() {
  const {
    firebaseUser,
    profile,
    isAuthenticated,
    loading,
    getIdToken,
    logout,
    refreshProfile,
    updateDisplayNameLocal,
  } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [bookmarkedArticles, setBookmarkedArticles] = useState<Article[]>([]);
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    const currentName = profile?.displayName || firebaseUser?.displayName || '';
    if (currentName) {
      setDisplayNameInput(currentName);
    }
  }, [profile?.displayName, firebaseUser?.displayName]);

  useEffect(() => {
    if (!firebaseUser) {
      setBookmarkedArticles([]);
      return;
    }
    getIdToken().then((token) => {
      if (token) {
        fetchBookmarkedArticles(token)
          .then(setBookmarkedArticles)
          .catch(() => showToast('Failed to load saved bookmarks.', 'error'));
      }
    });
  }, [firebaseUser, profile?.bookmarks, getIdToken, showToast]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextName = displayNameInput.trim();
    if (!firebaseUser || !nextName) return;
    setSavingSettings(true);
    try {
      await updateDisplayNameLocal(nextName);
      const token = await getIdToken();
      if (token) {
        await updateUserPreferences(token, { displayName: nextName }).catch(() => {});
        await refreshProfile().catch(() => {});
      }
      showToast('Account settings updated.', 'success');
    } catch {
      showToast('Failed to update account settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    showToast('Signed out successfully.', 'info');
    navigate('/');
  };

  if (loading) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12">
        <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg-muted)]" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      <SeoHead
        title="Your Profile & Bookmarks"
        description="Manage your saved TechSphere articles, reading history, and account settings."
        canonicalPath="/bookmarks"
      />

      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-6">
        <div>
          <h1 className="text-xl font-extrabold text-[var(--text-primary)]">
            {profile?.displayName || firebaseUser?.displayName || firebaseUser?.email}
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            {profile?.email || firebaseUser?.email}
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </header>

      <section className="space-y-4">
        <h2 className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]">
          <Bookmark className="h-4 w-4 text-sky-600" />
          Saved Bookmarks ({bookmarkedArticles.length})
        </h2>
        {bookmarkedArticles.length === 0 ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-6 text-xs text-[var(--text-muted)]">
            No saved articles yet. Click Save on any story to bookmark it.
          </div>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {bookmarkedArticles.map((article) => (
              <NewsCard key={article.id} article={article} variant="standard" />
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
            <History className="h-4 w-4 text-sky-600" />
            Recent Reading History
          </h2>
          {!profile?.readingHistory?.length ? (
            <p className="text-xs text-[var(--text-muted)]">
              Your recently read articles appear here.
            </p>
          ) : (
            <ul className="space-y-2 text-xs">
              {profile.readingHistory.map((item) => (
                <li key={item.articleId}>
                  <Link
                    to={`/news/${item.slug}`}
                    className="font-medium text-sky-700 hover:underline dark:text-sky-400"
                  >
                    {item.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {firebaseUser && (
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
              <Settings className="h-4 w-4 text-sky-600" />
              Account Settings
            </h2>
            <form onSubmit={handleSaveSettings} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
              </div>
              <button
                type="submit"
                disabled={savingSettings}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
              >
                {savingSettings ? 'Saving...' : 'Save Settings'}
              </button>
            </form>
          </section>
        )}
      </div>
    </main>
  );
}
