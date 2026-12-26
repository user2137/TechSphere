import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Clock, ExternalLink, Layers, Bookmark } from 'lucide-react';
import { Article } from '@techsphere/shared';
import { formatPublishedDate, formatRelativeTime } from '../utils/articleHelpers';
import { CategoryFallbackImage } from './CategoryFallbackImage';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { toggleBookmark } from '../services/newsApi';

interface NewsCardProps {
  article: Article;
  variant?: 'featured' | 'standard' | 'compact';
}

export function NewsCard({ article, variant = 'standard' }: NewsCardProps) {
  const [imgBroken, setImgBroken] = useState(false);
  const [saving, setSaving] = useState(false);
  const { firebaseUser, profile, getIdToken, refreshProfile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const isBookmarked = Boolean(profile?.bookmarks?.includes(article.id));
  const showRealImage = Boolean(article.imageUrl && !imgBroken);

  const handleBookmarkClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!firebaseUser) {
      showToast('Please sign in to save bookmarks.', 'info');
      navigate('/login');
      return;
    }
    setSaving(true);
    try {
      const token = await getIdToken();
      if (token) {
        const updated = await toggleBookmark(token, article.id);
        await refreshProfile();
        const added = updated.includes(article.id);
        showToast(added ? 'Bookmark added.' : 'Bookmark removed.', 'success');
      }
    } catch {
      showToast('Failed to update bookmark.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (variant === 'compact') {
    return (
      <article className="group flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] py-3.5 last:border-b-0">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center gap-2 text-[11px] font-medium text-[var(--text-muted)]">
            <Link
              to={`/category/${article.categorySlug}`}
              className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
            >
              {article.categoryName}
            </Link>
            <span>·</span>
            <span>{formatRelativeTime(article.publishedAt)}</span>
          </div>
          <Link
            to={`/news/${article.slug}`}
            className="block text-sm font-semibold leading-snug text-[var(--text-primary)] group-hover:text-sky-700 dark:group-hover:text-sky-400 transition-colors line-clamp-2"
          >
            {article.originalTitle}
          </Link>
          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <span>{article.sourceName}</span>
            <span>·</span>
            <span>{article.readingTimeMinutes} min read</span>
          </div>
        </div>
        <Link to={`/news/${article.slug}`} className="shrink-0 overflow-hidden rounded-lg">
          {showRealImage ? (
            <img
              src={article.imageUrl}
              alt={`${article.originalTitle} — ${article.sourceName}`}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setImgBroken(true)}
              className="h-16 w-20 object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <CategoryFallbackImage
              categorySlug={article.categorySlug}
              categoryName={article.categoryName}
              sourceName={article.sourceName}
              title={article.originalTitle}
              keywords={article.keywords}
              compact
              className="h-16 w-20"
            />
          )}
        </Link>
      </article>
    );
  }

  if (variant === 'featured') {
    return (
      <article className="group flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] transition-shadow hover:shadow-md">
        <Link
          to={`/news/${article.slug}`}
          className="relative aspect-[16/9] overflow-hidden bg-[var(--bg-muted)]"
        >
          {showRealImage ? (
            <img
              src={article.imageUrl}
              alt={`${article.originalTitle} — ${article.sourceName}`}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setImgBroken(true)}
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
          ) : (
            <CategoryFallbackImage
              categorySlug={article.categorySlug}
              categoryName={article.categoryName}
              sourceName={article.sourceName}
              title={article.originalTitle}
              keywords={article.keywords}
              className="h-full w-full"
            />
          )}
          <div className="absolute start-3 top-3 flex items-center gap-2">
            <span className="rounded-md bg-slate-900/85 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
              {article.categoryName}
            </span>
            {article.crossSourceCount > 1 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-sky-600/90 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                <Layers className="h-3 w-3" />
                {article.crossSourceCount} sources
              </span>
            )}
          </div>
          {showRealImage && article.imageAttribution && (
            <span className="absolute bottom-2 end-2 rounded bg-black/60 px-2 py-0.5 text-[10px] text-white/90">
              {article.imageAttribution}
            </span>
          )}
        </Link>

        <div className="flex flex-1 flex-col justify-between p-5">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="font-semibold text-[var(--text-primary)]">{article.sourceName}</span>
              <span>·</span>
              <time dateTime={article.publishedAt}>{formatPublishedDate(article.publishedAt)}</time>
            </div>

            <Link to={`/news/${article.slug}`}>
              <h2 className="text-xl sm:text-2xl font-bold leading-tight tracking-tight text-[var(--text-primary)] group-hover:text-sky-700 dark:group-hover:text-sky-400 transition-colors">
                {article.originalTitle}
              </h2>
            </Link>

            <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)] line-clamp-3">
              {article.aiSummary}
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              {article.readingTimeMinutes} min report
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={handleBookmarkClick}
                aria-label={isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
                className={`inline-flex items-center gap-1 font-medium transition-colors ${
                  isBookmarked
                    ? 'text-sky-600 dark:text-sky-400'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                <span>{isBookmarked ? 'Saved' : 'Save'}</span>
              </button>
              <a
                href={article.originalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-400"
              >
                Original article
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      </article>
    );
  }

  // Standard card
  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] transition-shadow hover:shadow-md">
      <Link
        to={`/news/${article.slug}`}
        className="relative aspect-[16/10] overflow-hidden bg-[var(--bg-muted)]"
      >
        {showRealImage ? (
          <img
            src={article.imageUrl}
            alt={`${article.originalTitle} — ${article.sourceName}`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgBroken(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <CategoryFallbackImage
            categorySlug={article.categorySlug}
            categoryName={article.categoryName}
            sourceName={article.sourceName}
            title={article.originalTitle}
            keywords={article.keywords}
            className="h-full w-full"
          />
        )}
      </Link>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
            <Link
              to={`/category/${article.categorySlug}`}
              className="font-semibold uppercase tracking-wide text-sky-700 hover:underline dark:text-sky-400"
            >
              {article.categoryName}
            </Link>
            {article.crossSourceCount > 1 && (
              <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                <Layers className="h-2.5 w-2.5" />
                {article.crossSourceCount} sources
              </span>
            )}
          </div>

          <Link to={`/news/${article.slug}`}>
            <h3 className="text-base font-bold leading-snug text-[var(--text-primary)] group-hover:text-sky-700 dark:group-hover:text-sky-400 transition-colors line-clamp-2">
              {article.originalTitle}
            </h3>
          </Link>

          <p className="mt-2 text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)] line-clamp-3">
            {article.aiSummary}
          </p>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
          <div className="min-w-0 truncate">
            <span className="font-semibold text-[var(--text-secondary)]">{article.sourceName}</span>
            <span className="mx-1.5">·</span>
            <span>{formatRelativeTime(article.publishedAt)}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={handleBookmarkClick}
              aria-label={isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
              className={`transition-colors ${
                isBookmarked
                  ? 'text-sky-600 dark:text-sky-400'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
            </button>
            <a
              href={article.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Read original article on ${article.sourceName}`}
              className="text-sky-700 hover:text-sky-800 dark:text-sky-400"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </article>
  );
}
