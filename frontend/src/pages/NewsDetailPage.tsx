import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ExternalLink,
  Clock,
  Share2,
  Check,
  Sparkles,
  Layers,
  Bookmark,
  Shield,
  Building2,
  Cpu,
  Loader2,
} from 'lucide-react';
import {
  fetchArticleBySlug,
  fetchArticles,
  recordReadingHistory,
  toggleBookmark,
} from '../services/newsApi';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatPublishedDate } from '../utils/articleHelpers';
import { CategoryFallbackImage } from '../components/CategoryFallbackImage';
import { NewsCard } from '../components/NewsCard';
import { SeoHead } from '../components/SeoHead';

export function NewsDetailPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { firebaseUser, profile, getIdToken, refreshProfile } = useAuth();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const [savingBookmark, setSavingBookmark] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);

  const {
    data: article,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['article', slug],
    queryFn: () => fetchArticleBySlug(slug),
  });

  const relatedSentinelRef = useRef<HTMLDivElement | null>(null);

  const {
    data: relatedData,
    fetchNextPage: fetchNextRelated,
    hasNextPage: hasMoreRelated,
    isFetchingNextPage: isFetchingMoreRelated,
  } = useInfiniteQuery({
    queryKey: ['article-related-infinite', article?.categorySlug, article?.id],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      fetchArticles({
        categorySlug: article!.categorySlug,
        page: pageParam,
        pageSize: 3,
        sort: 'latest',
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: Boolean(article?.categorySlug),
  });

  const related = useMemo(() => {
    const seen = new Set<string>();
    const list = [];
    for (const page of relatedData?.pages ?? []) {
      for (const item of page.items) {
        if (item.id !== article?.id && !seen.has(item.id)) {
          seen.add(item.id);
          list.push(item);
        }
      }
    }
    return list;
  }, [relatedData?.pages, article?.id]);

  const relatedTotal = Math.max(
    related.length,
    (relatedData?.pages[0]?.total ?? 0) > 0 ? (relatedData?.pages[0]?.total ?? 0) - 1 : 0
  );

  useEffect(() => {
    const el = relatedSentinelRef.current;
    if (!el || !hasMoreRelated || isFetchingMoreRelated) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          fetchNextRelated();
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMoreRelated, isFetchingMoreRelated, fetchNextRelated]);

  useEffect(() => {
    setImgBroken(false);
  }, [slug]);

  useEffect(() => {
    if (!article || !firebaseUser) return;
    getIdToken().then((token) => {
      if (token) {
        recordReadingHistory(token, {
          articleId: article.id,
          slug: article.slug,
          title: article.originalTitle,
        }).catch(() => {});
      }
    });
  }, [article, firebaseUser, getIdToken]);

  if (isLoading) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10 space-y-6 animate-pulse">
        <div className="h-4 w-32 rounded bg-[var(--bg-muted)]" />
        <div className="h-10 w-3/4 rounded bg-[var(--bg-muted)]" />
        <div className="aspect-[16/9] w-full rounded-xl bg-[var(--bg-muted)]" />
        <div className="space-y-3">
          <div className="h-4 w-full rounded bg-[var(--bg-muted)]" />
          <div className="h-4 w-5/6 rounded bg-[var(--bg-muted)]" />
        </div>
      </main>
    );
  }

  if (isError || !article) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">Article not found</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          This story may have been moved or is no longer available.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-sky-500 dark:text-slate-950"
        >
          <ArrowLeft className="h-4 w-4" />
          Return Home
        </Link>
      </main>
    );
  }

  const isBookmarked = Boolean(profile?.bookmarks?.includes(article.id));
  const showRealImage = Boolean(article.imageUrl && !imgBroken);
  const summaryParagraphs = article.aiSummary
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      showToast('Article link copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Unable to copy link.', 'error');
    }
  };

  const handleShareX = () => {
    showToast('Opening share dialog...', 'info');
  };

  const handleToggleBookmark = async () => {
    if (!firebaseUser) return;
    setSavingBookmark(true);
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
      setSavingBookmark(false);
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <SeoHead
        title={article.originalTitle}
        description={article.aiSummary}
        canonicalPath={`/news/${article.slug}`}
        imageUrl={article.imageUrl}
        type="article"
        publishedAt={article.publishedAt}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'NewsArticle',
          headline: article.originalTitle,
          description: article.aiSummary,
          datePublished: article.publishedAt,
          publisher: { '@type': 'Organization', name: article.sourceName },
        }}
      />

      {/* Back & Breadcrumb */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <Link to="/" className="hover:text-[var(--text-primary)]">
            Home
          </Link>
          <span>/</span>
          <Link
            to={`/category/${article.categorySlug}`}
            className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
          >
            {article.categoryName}
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Share2 className="h-3.5 w-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Copy Link'}</span>
          </button>
          <a
            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(article.originalTitle)}&url=${encodeURIComponent(window.location.href)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleShareX}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
          >
            Share on X
          </a>
          {firebaseUser ? (
            <button
              type="button"
              disabled={savingBookmark}
              onClick={handleToggleBookmark}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                isBookmarked
                  ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
              <span>{isBookmarked ? 'Saved' : 'Save'}</span>
            </button>
          ) : (
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
            >
              <Bookmark className="h-3.5 w-3.5" />
              <span>Sign in to Save</span>
            </Link>
          )}
        </div>
      </div>

      {/* Article Header */}
      <article className="space-y-6">
        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="rounded-md bg-sky-100 px-2.5 py-1 font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-300">
              {article.categoryName}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-1 font-medium text-[var(--text-secondary)]">
              <Shield className="h-3.5 w-3.5 text-emerald-600" />
              Source Tier: {article.aiMetadata.credibilityTier} (
              {(article.aiMetadata.confidenceScore * 100).toFixed(0)}%)
            </span>
            {article.crossSourceCount > 1 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-1 font-medium text-[var(--text-secondary)]">
                <Layers className="h-3.5 w-3.5 text-sky-600" />
                Reported by {article.crossSourceCount} independent outlets
              </span>
            )}
          </div>

          <h1 className="text-2xl sm:text-4xl font-extrabold leading-tight tracking-tight text-[var(--text-primary)]">
            {article.originalTitle}
          </h1>

          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">
              Original Publisher: {article.sourceName}
            </span>
            {article.author && (
              <>
                <span>·</span>
                <span>By {article.author}</span>
              </>
            )}
            <span>·</span>
            <time dateTime={article.publishedAt}>{formatPublishedDate(article.publishedAt)}</time>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              {article.readingTimeMinutes} min read
            </span>
          </div>
        </header>

        {/* Featured Image */}
        <figure className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-muted)]">
          {showRealImage ? (
            <>
              <img
                src={article.imageUrl}
                alt={`${article.originalTitle} — ${article.sourceName}`}
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImgBroken(true)}
                className="aspect-[16/9] w-full object-cover"
              />
              {article.imageAttribution && (
                <figcaption className="border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
                  {article.imageAttribution}
                </figcaption>
              )}
            </>
          ) : (
            <CategoryFallbackImage
              categorySlug={article.categorySlug}
              categoryName={article.categoryName}
              sourceName={article.sourceName}
              title={article.originalTitle}
              keywords={article.keywords}
              className="aspect-[16/9] w-full"
            />
          )}
        </figure>

        {/* AI-Generated Detailed Report */}
        <section className="rounded-2xl border border-sky-200 bg-sky-50/60 p-5 sm:p-6 dark:border-sky-900/60 dark:bg-sky-950/20">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300">
              <Sparkles className="h-4 w-4" />
              {article.aiMetadata.modelUsed === 'pending-ai' ? 'Detailed Publisher Briefing' : 'AI-Generated Detailed Report'}
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              Synthesized from {article.sourceName} · Not the original full article
            </span>
          </div>
          <div className="space-y-4 text-base leading-relaxed text-[var(--text-primary)]">
            {summaryParagraphs.map((paragraph, idx) => (
              <p key={idx}>{paragraph}</p>
            ))}
          </div>
          {article.originalDescription &&
            article.originalDescription.trim().length > article.aiSummary.trim().length + 40 && (
              <div className="mt-5 border-t border-sky-200/70 pt-4 dark:border-sky-900/60">
                <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Publisher Full Context
                </h2>
                <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                  {article.originalDescription}
                </p>
              </div>
            )}
        </section>

        {/* Story Intelligence & Metadata */}
        <section className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 sm:grid-cols-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Publisher
            </p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
              {article.sourceName}
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">{article.sourceDomain}</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Language &amp; Read
            </p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
              {article.originalLanguage.toUpperCase()} · {article.readingTimeMinutes} min read
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">{article.views} views</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Published
            </p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--text-primary)]">
              {formatPublishedDate(article.publishedAt)}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Verification
            </p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--text-primary)] capitalize">
              {article.aiMetadata.credibilityTier.replace('_', ' ')} (
              {(article.aiMetadata.confidenceScore * 100).toFixed(0)}%)
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Model: {article.aiMetadata.modelUsed}
            </p>
          </div>
        </section>

        {/* Highlights & Key Facts */}
        <div className="grid gap-6 md:grid-cols-2">
          {article.highlights.length > 0 && (
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
              <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                Article Highlights
              </h2>
              <ul className="space-y-2.5 text-sm text-[var(--text-secondary)] list-disc ps-5">
                {article.highlights.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </section>
          )}

          {article.importantFacts.length > 0 && (
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
              <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                Important Facts
              </h2>
              <ul className="space-y-2 text-sm text-[var(--text-secondary)]">
                {article.importantFacts.map((fact, idx) => (
                  <li
                    key={idx}
                    className="rounded-lg bg-[var(--bg-primary)] px-3 py-2 font-mono-tech text-xs"
                  >
                    {fact}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Entities & Keywords */}
        {(article.entities.companies.length > 0 ||
          article.entities.technologies.length > 0 ||
          article.keywords.length > 0) && (
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {article.entities.companies.length > 0 && (
                <div>
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    <Building2 className="h-3.5 w-3.5" />
                    Companies &amp; Organizations
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {article.entities.companies.map((c) => (
                      <Link
                        key={c}
                        to={`/search?q=${encodeURIComponent(c)}`}
                        className="rounded-md bg-[var(--bg-muted)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:text-sky-600"
                      >
                        {c}
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {article.entities.technologies.length > 0 && (
                <div>
                  <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    <Cpu className="h-3.5 w-3.5" />
                    Technologies Mentioned
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {article.entities.technologies.map((t) => (
                      <Link
                        key={t}
                        to={`/search?q=${encodeURIComponent(t)}`}
                        className="rounded-md bg-[var(--bg-muted)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:text-sky-600"
                      >
                        {t}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {article.keywords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-3">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">Topics:</span>
                {article.keywords.map((kw) => (
                  <Link
                    key={kw}
                    to={`/search?q=${encodeURIComponent(kw)}`}
                    className="rounded-full border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-sky-500"
                  >
                    #{kw}
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Original Source Attribution & CTA */}
        <section className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-6 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Original Source Attribution
            </p>
            <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">
              Published by {article.sourceName} ({article.sourceDomain})
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Read the complete reporting, quotes, and full context on the publisher&apos;s website.
            </p>
          </div>
          <a
            href={article.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400 transition-colors"
          >
            Read Original Article
            <ExternalLink className="h-4 w-4" />
          </a>
        </section>
      </article>

      {/* Related News (Infinite scroll in sets of 3 from the same category) */}
      {(related.length > 0 || hasMoreRelated) && (
        <section className="mt-14 border-t border-[var(--border-subtle)] pt-8">
          <div className="mb-5 flex items-center justify-between gap-2">
            <h2 className="text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
              More in {article.categoryName}
            </h2>
            <span className="text-xs text-[var(--text-muted)]">
              Showing {related.length} of {relatedTotal}
            </span>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 transition-all duration-300">
            {related.map((item) => (
              <NewsCard key={item.id} article={item} variant="standard" />
            ))}
          </div>

          <div
            ref={relatedSentinelRef}
            className="mt-8 flex flex-col items-center justify-center gap-3 pt-4 text-center"
          >
            {isFetchingMoreRelated && (
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-sky-600 dark:text-sky-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading more {article.categoryName} stories...
              </span>
            )}
            {hasMoreRelated && !isFetchingMoreRelated && (
              <button
                type="button"
                onClick={() => fetchNextRelated()}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
              >
                Load more stories
              </button>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
