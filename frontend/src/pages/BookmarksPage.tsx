import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, ChevronRight, History, LogOut, Settings } from 'lucide-react';
import { Article } from '@techsphere/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchBookmarkedArticles, updateUserPreferences } from '../services/newsApi';
import { formatRelativeTime } from '../utils/articleHelpers';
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
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [showAllBookmarks, setShowAllBookmarks] = useState(false);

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
          <>
            <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
              {(showAllBookmarks
                ? bookmarkedArticles
                : bookmarkedArticles.slice(0, 6)
              ).map((article, idx) => (
                <li key={article.id}>
                  <Link
                    to={`/news/${article.slug}`}
                    className="group flex items-start justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-muted)]"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)] text-[10px] font-bold text-[var(--text-muted)] group-hover:bg-sky-100 group-hover:text-sky-700 dark:group-hover:bg-sky-950 dark:group-hover:text-sky-300">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold leading-snug text-[var(--text-primary)] line-clamp-2 group-hover:text-sky-700 dark:group-hover:text-sky-400">
                          {article.originalTitle}
                        </p>
                        {article.publishedAt && (
                          <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            Saved &middot; {formatRelativeTime(article.publishedAt)}
                          </p>
                        )}
                      </div>
                    </div>
                    <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-sky-600 dark:group-hover:text-sky-400" />
                  </Link>
                </li>
              ))}
            </ul>
            {bookmarkedArticles.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllBookmarks((prev) => !prev)}
                className="mt-3 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
              >
                {showAllBookmarks
                  ? 'Show less'
                  : `Show all ${bookmarkedArticles.length} bookmarks`}
              </button>
            )}
          </>
        )}
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
              <History className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              Recent Reading History
            </h2>
            {profile?.readingHistory?.length ? (
              <span className="rounded-full bg-[var(--bg-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                {profile.readingHistory.length}
              </span>
            ) : null}
          </div>
          {!profile?.readingHistory?.length ? (
            <p className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-primary)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
              Your recently read articles will appear here.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)]/40 overflow-hidden">
                {(showAllHistory
                  ? profile.readingHistory
                  : profile.readingHistory.slice(0, 6)
                ).map((item, idx) => (
                  <li key={item.articleId}>
                    <Link
                      to={`/news/${item.slug}`}
                      className="group flex items-start justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-muted)]"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)] text-[10px] font-bold text-[var(--text-muted)] group-hover:bg-sky-100 group-hover:text-sky-700 dark:group-hover:bg-sky-950 dark:group-hover:text-sky-300">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold leading-snug text-[var(--text-primary)] line-clamp-2 group-hover:text-sky-700 dark:group-hover:text-sky-400">
                            {item.title}
                          </p>
                          {item.readAt && (
                            <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                              Read {formatRelativeTime(item.readAt)}
                            </p>
                          )}
                        </div>
                      </div>
                      <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-sky-600 dark:group-hover:text-sky-400" />
                    </Link>
                  </li>
                ))}
              </ul>
              {profile.readingHistory.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllHistory((prev) => !prev)}
                  className="mt-3 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                >
                  {showAllHistory
                    ? 'Show less'
                    : `Show all ${profile.readingHistory.length} stories`}
                </button>
              )}
            </>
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
