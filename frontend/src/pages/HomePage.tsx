import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { TrendingUp, Sparkles, ArrowRight, AlertCircle } from 'lucide-react';
import { CATEGORIES } from '@techsphere/shared';
import { fetchArticles } from '../services/newsApi';
import { useToast } from '../context/ToastContext';
import { BreakingNewsBar } from '../components/BreakingNewsBar';
import { NewsCard } from '../components/NewsCard';
import { FeedSkeleton } from '../components/Skeletons';
import { NewsletterSection } from '../components/NewsletterSection';
import { SeoHead } from '../components/SeoHead';

export function HomePage() {
  const { showToast } = useToast();
  const [sort, setSort] = useState<'latest' | 'trending' | 'popular'>('latest');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['articles', 'home', sort],
    queryFn: () => fetchArticles({ page: 1, pageSize: 24, sort }),
  });

  useEffect(() => {
    if (isError) {
      showToast('Unable to load news feed. Check your network connection.', 'error');
    }
  }, [isError, showToast]);

  const articles = data?.items ?? [];
  const featured =
    articles.filter((a) => a.isFeatured).length > 0
      ? articles.filter((a) => a.isFeatured).slice(0, 3)
      : articles.slice(0, 3);
  const trending = [...articles]
    .sort((a, b) => Number(b.isTrending) - Number(a.isTrending) || b.views - a.views)
    .slice(0, 5);
  const latest = articles.filter((a) => !featured.some((f) => f.id === a.id)).slice(0, 9);
  const recommended = articles.slice(3, 6);

  return (
    <div>
      <SeoHead
        title="Global Technology News & AI Editorial Reports"
        description="Global AI-powered technology news aggregation from trusted publishers worldwide."
        canonicalPath="/"
      />
      {!isLoading && !isError && <BreakingNewsBar articles={articles} />}

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-12">
        {/* Top Filter & Sort Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-2.5">
          <span className="text-xs font-semibold text-[var(--text-secondary)]">
            Live Global Feed ({data?.total ?? 0} stories)
          </span>
          <div className="flex items-center gap-1.5">
            {(['latest', 'trending', 'popular'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setSort(option)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                  sort === option
                    ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                }`}
              >
                {option === 'popular' ? 'Most Popular' : option}
              </button>
            ))}
          </div>
        </div>

        {/* Error State */}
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
        {isLoading && <FeedSkeleton count={6} />}

        {!isLoading && !isError && articles.length === 0 && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-12 text-center">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Collecting live technology news...
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              The initial RSS &amp; AI ingestion cycle is populating Firestore. Refresh in a few
              seconds.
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

        {!isLoading && !isError && articles.length > 0 && (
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

            {/* Category Navigation Grid */}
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
              <div className="grid gap-2.5 grid-cols-2 sm:grid-cols-4 lg:grid-cols-8">
                {CATEGORIES.map((cat) => (
                  <Link
                    key={cat.slug}
                    to={`/category/${cat.slug}`}
                    className="group flex flex-col justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 hover:border-sky-500/50 hover:shadow-sm transition-all"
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

            {/* Latest News Feed */}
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
                    View all stories
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {latest.map((article) => (
                    <NewsCard key={article.id} article={article} variant="standard" />
                  ))}
                </div>
              </section>
            )}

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

            {/* Newsletter */}
            <NewsletterSection />
          </>
        )}
      </main>
    </div>
  );
}
