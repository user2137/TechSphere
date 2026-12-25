import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { CATEGORIES } from '@techsphere/shared';
import { fetchArticles } from '../services/newsApi';
import { useToast } from '../context/ToastContext';
import { NewsCard } from '../components/NewsCard';
import { FeedSkeleton } from '../components/Skeletons';

export function SearchPage() {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') ?? '';
  const [query, setQuery] = useState(initialQuery);
  const [categorySlug, setCategorySlug] = useState('all');
  useEffect(() => setQuery(initialQuery), [initialQuery]);
  const [sort, setSort] = useState<'latest' | 'trending' | 'popular'>('latest');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['articles', 'search', initialQuery, categorySlug, sort],
    queryFn: () =>
      fetchArticles({
        search: initialQuery,
        categorySlug,
        sort,
        pageSize: 24,
      }),
  });

  const articles = data?.items ?? [];

  useEffect(() => {
    if (!isLoading && !isError && initialQuery && articles.length === 0) {
      showToast(`No search results found for "${initialQuery}".`, 'info');
    }
  }, [isLoading, isError, initialQuery, articles.length, showToast]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchParams(query.trim() ? { q: query.trim() } : {});
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      <header className="space-y-4 border-b border-[var(--border-subtle)] pb-6">
        <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)]">
          Global Technology Search
        </h1>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search headlines, technologies, companies, or keywords..."
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] py-2.5 ps-9 pe-4 text-sm text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
            />
          </div>

          <select
            value={categorySlug}
            onChange={(e) => setCategorySlug(e.target.value)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2.5 text-sm text-[var(--text-primary)]"
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as 'latest' | 'trending' | 'popular')}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2.5 text-sm text-[var(--text-primary)]"
          >
            <option value="latest">Latest</option>
            <option value="trending">Trending</option>
            <option value="popular">Most Popular</option>
          </select>

          <button
            type="submit"
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white dark:bg-sky-500 dark:text-slate-950"
          >
            Search
          </button>
        </form>
      </header>

      {isLoading ? (
        <FeedSkeleton count={6} />
      ) : articles.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-12 text-center">
          <p className="text-base font-semibold text-[var(--text-primary)]">No matching articles</p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Try different keywords or clear your category filter.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {articles.map((article) => (
            <NewsCard key={article.id} article={article} variant="standard" />
          ))}
        </div>
      )}
    </main>
  );
}
