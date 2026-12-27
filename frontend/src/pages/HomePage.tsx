import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { TrendingUp, Sparkles, ArrowRight, AlertCircle, Loader2 } from 'lucide-react';
import { Article, CATEGORIES } from '@techsphere/shared';
import { fetchArticles } from '../services/newsApi';
import { useToast } from '../context/ToastContext';
import { BreakingNewsBar } from '../components/BreakingNewsBar';
import { NewsCard } from '../components/NewsCard';
import { FeedSkeleton } from '../components/Skeletons';
import { SeoHead } from '../components/SeoHead';
import { Footer } from '../components/Footer';

const HOME_PAGE_SIZE = 15;

export function HomePage() {
  const { showToast } = useToast();
  const [sort, setSort] = useState<'latest' | 'trending' | 'popular'>('latest');
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const everHadDataRef = useRef(false);
  const previousArticlesRef = useRef<Article[]>([]);

  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['articles', 'home', sort],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchArticles({ page: pageParam, pageSize: HOME_PAGE_SIZE, sort }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
  });

  useEffect(() => {
    if (isError) {
      showToast('Unable to load news feed. Check your network connection.', 'error');
    }
  }, [isError, showToast]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          fetchNextPage();
        }
      },
      { rootMargin: '300px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const articles = useMemo(() => {
    const seen = new Set<string>();
    const merged = [];
    for (const page of data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
    }
    return merged;
  }, [data?.pages]);

  useEffect(() => {
    if (articles.length > 0) {
      everHadDataRef.current = true;
      previousArticlesRef.current = articles;
    }
  }, [articles]);

  const isInitialLoading = isLoading && !everHadDataRef.current;
  const isFilterLoading = isLoading && everHadDataRef.current;
  const displayedArticles =
    isFilterLoading && previousArticlesRef.current.length > 0
      ? previousArticlesRef.current
      : articles;

  const totalCount = data?.pages[0]?.total ?? null;
  const isShowingStale = Boolean(data?.pages.some((p) => p.isStale));

  const featured =
    displayedArticles.filter((a) => a.isFeatured).length > 0
      ? displayedArticles.filter((a) => a.isFeatured).slice(0, 3)
      : displayedArticles.slice(0, 3);
  const maxPublished = displayedArticles.reduce((m, a) => Math.max(m, new Date(a.publishedAt).getTime()), 0);
  const trendingScore = (a: (typeof displayedArticles)[number]) => {
    const ageHours = Math.max(0, (maxPublished - new Date(a.publishedAt).getTime()) / 3600000);
    const engagement = (a.views ?? 0) + (a.crossSourceCount ?? 1);
    const boost = a.isTrending ? 2 : 1;
    return (engagement * boost) / (ageHours + 2);
  };
  const trending = [...displayedArticles]
    .sort((a, b) => trendingScore(b) - trendingScore(a))
    .slice(0, 5);
  const latest = displayedArticles.filter((a) => !featured.some((f) => f.id === a.id));
  const recommended = displayedArticles.slice(3, 6);

  return (
    <div>
      <SeoHead
        title="Global Technology News & AI Editorial Reports"
        description="Global AI-powered technology news aggregation from trusted publishers worldwide."
        canonicalPath="/"
      />
      {!isLoading && !isError && <BreakingNewsBar articles={displayedArticles} />}

      <main className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-8 lg:px-8 space-y-8 sm:space-y-12">
        {/* Top Filter & Sort Bar */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
            <span className="truncate text-[11px] sm:text-xs font-semibold text-[var(--text-secondary)]">
              <span className="sm:hidden">Live Feed ({totalCount ?? '…'})</span>
              <span className="hidden sm:inline">Live Global Feed ({totalCount ?? '…'} stories)</span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1 rounded-lg bg-[var(--bg-muted)] p-0.5 sm:gap-1.5 sm:bg-transparent sm:p-0 overflow-x-auto no-scrollbar swipe-rail">
            {(['latest', 'trending', 'popular'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setSort(option)}
                className={`shrink-0 rounded-md sm:rounded-lg px-2 py-1 sm:px-3 text-[11px] sm:text-xs font-semibold capitalize transition-colors ${
                  sort === option
                    ? 'bg-slate-900 text-white shadow-xs dark:bg-sky-500 dark:text-slate-950'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                }`}
              >
                {option === 'popular' ? (
                  <>
                    <span className="sm:hidden">Popular</span>
                    <span className="hidden sm:inline">Most Popular</span>
                  </>
                ) : (
                  option
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Error State */}
        {isShowingStale && !isLoading && !isError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
            Showing previously updated news. Live updates will resume shortly.
          </div>
        )}

        {isError && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50 p-8 text-center dark:border-red-900 dark:bg-red-950/30">
            <AlertCircle className="h-8 w-8 text-red-600 dark:text-red-400" />
            <h2 className="mt-2 text-base font-semibold text-[var(--text-primary)]">
              Unable to load news feed
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Please verify the backend API is running and try again.
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-sky-500 dark:text-slate-950"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading State */}
        {isInitialLoading && <FeedSkeleton count={6} />}
        {isFilterLoading && (
          <div className="flex items-center gap-2 px-1 py-2 text-xs font-semibold text-sky-600 dark:text-sky-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading {sort} feed...
          </div>
        )}

        {!isLoading && !isError && displayedArticles.length === 0 && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-12 text-center">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              No articles found
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              No stories match the selected filter yet. Try another tab or refresh.
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-sky-500 dark:text-slate-950"
            >
              Refresh Feed
            </button>
          </div>
        )}

        {!isLoading && !isError && displayedArticles.length > 0 && (
          <>
            {/* Featured Stories + Trending Sidebar */}
            <section aria-labelledby="featured-heading" className="grid gap-8 lg:grid-cols-12">
              <div className="lg:col-span-8 space-y-5">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                  <h1
                    id="featured-heading"
                    className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--text-primary)]"
                  >
                    Featured Technology Stories
                  </h1>
                  <span className="font-mono-tech text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    Global Edition
                  </span>
                </div>

                {featured[0] && <NewsCard article={featured[0]} variant="featured" />}

                {featured.length > 1 && (
                  <div className="grid gap-5 sm:grid-cols-2">
                    {featured.slice(1, 3).map((article) => (
                      <NewsCard key={article.id} article={article} variant="standard" />
                    ))}
                  </div>
                )}
              </div>

              {/* Trending News Sidebar */}
              <aside className="lg:col-span-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
                  <div className="mb-3 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                    <h2 className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]">
                      <TrendingUp className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                      Trending Now
                    </h2>
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">
                      Most Read
                    </span>
                  </div>
                  <div>
                    {trending.map((article) => (
                      <NewsCard key={article.id} article={article} variant="compact" />
                    ))}
                  </div>
                </div>
              </aside>
            </section>

            {/* Category Navigation Strip (Finger-swipeable on mobile, grid on desktop) */}
            <section aria-labelledby="categories-heading">
              <div className="mb-4 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                <h2
                  id="categories-heading"
                  className="text-lg font-extrabold tracking-tight text-[var(--text-primary)]"
                >
                  Explore Technology Beats
                </h2>
                <span className="text-xs text-[var(--text-muted)]">
                  {CATEGORIES.length} Specialized Categories
                </span>
              </div>
              <div className="flex gap-2.5 overflow-x-auto no-scrollbar swipe-rail pb-1 sm:grid sm:grid-cols-4 sm:overflow-visible lg:grid-cols-8">
                {CATEGORIES.map((cat) => (
                  <Link
                    key={cat.slug}
                    to={`/category/${cat.slug}`}
                    className="group min-w-[140px] shrink-0 snap-start sm:min-w-0 flex flex-col justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 hover:border-sky-500/50 hover:shadow-sm transition-all"
                  >
                    <span
                      className="mb-2 h-1.5 w-6 rounded-full"
                      style={{ backgroundColor: cat.accentColor }}
                    />
                    <span className="text-xs font-semibold text-[var(--text-primary)] group-hover:text-sky-700 dark:group-hover:text-sky-400">
                      {cat.name}
                    </span>
                  </Link>
                ))}
              </div>
            </section>

            {/* Recommended Articles */}
            {recommended.length > 0 && (
              <section aria-labelledby="recommended-heading">
                <div className="mb-5 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                  <h2
                    id="recommended-heading"
                    className="flex items-center gap-2 text-lg sm:text-xl font-extrabold tracking-tight text-[var(--text-primary)]"
                  >
                    <Sparkles className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                    Recommended Reading
                  </h2>
                  <span className="text-xs text-[var(--text-muted)]">Curated across beats</span>
                </div>
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {recommended.map((article) => (
                    <NewsCard key={article.id} article={article} variant="standard" />
                  ))}
                </div>
              </section>
            )}

            {/* Latest News Infinite Scroll Feed */}
            {latest.length > 0 && (
              <section aria-labelledby="latest-heading">
                <div className="mb-5 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                  <h2
                    id="latest-heading"
                    className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--text-primary)]"
                  >
                    Latest News
                  </h2>
                  <Link
                    to="/search"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline dark:text-sky-400"
                  >
                    Search all stories
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {latest.map((article) => (
                    <NewsCard key={article.id} article={article} variant="standard" />
                  ))}
                </div>

                {/* Infinite Scroll Sentinel & Status */}
                <div
                  ref={sentinelRef}
                  className="mt-8 flex flex-col items-center justify-center gap-3 border-t border-[var(--border-subtle)] pt-6 text-center"
                >
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Showing {displayedArticles.length} of {totalCount ?? '…'} stories
                  </span>
                  {isFetchingNextPage && (
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-sky-600 dark:text-sky-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading more stories...
                    </span>
                  )}
                  {hasNextPage && !isFetchingNextPage && (
                    <button
                      type="button"
                      onClick={() => fetchNextPage()}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
                    >
                      Load more stories
                    </button>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>
      {!isLoading && !hasNextPage && <Footer />}
    </div>
  );
}
