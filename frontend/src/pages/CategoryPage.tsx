import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CATEGORY_BY_SLUG } from '@techsphere/shared';
import { ArrowLeft, Filter } from 'lucide-react';
import { fetchArticles } from '../services/newsApi';
import { NewsCard } from '../components/NewsCard';
import { FeedSkeleton } from '../components/Skeletons';
import { SeoHead } from '../components/SeoHead';

export function CategoryPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const category = CATEGORY_BY_SLUG.get(slug);

  const [sort, setSort] = useState<'latest' | 'trending' | 'popular'>('latest');
  const [filterText, setFilterText] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearch(filterText), 400);
    return () => clearTimeout(t);
  }, [filterText]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['articles', 'category', slug, sort, search, page],
    queryFn: () =>
      fetchArticles({
        categorySlug: slug,
        sort,
        search,
        page,
        pageSize: 9,
      }),
  });

  if (!category) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">Category not found</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          The requested technology category does not exist.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-sky-500 dark:text-slate-950"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Homepage
        </Link>
      </main>
    );
  }

  const articles = data?.items ?? [];

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      <SeoHead
        title={category.name}
        description={category.description}
        canonicalPath={`/category/${category.slug}`}
      />
      {/* Category Header */}
      <header className="border-b border-[var(--border-subtle)] pb-6">
        <div
          className="mb-3 h-1.5 w-12 rounded-full"
          style={{ backgroundColor: category.accentColor }}
        />
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
          {category.name}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--text-secondary)]">
          {category.description}
        </p>

        {/* Filtering & Sorting Controls */}
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative max-w-xs w-full">
            <Filter className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="search"
              value={filterText}
              onChange={(e) => {
                setFilterText(e.target.value);
                setPage(1);
              }}
              placeholder={`Filter ${category.name}...`}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] py-2 ps-9 pe-3 text-xs text-[var(--text-primary)] focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-muted)]">Sort by:</span>
            {(['latest', 'trending', 'popular'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => {
                  setSort(option);
                  setPage(1);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                  sort === option
                    ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                    : 'border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                }`}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      </header>

      {isLoading && <FeedSkeleton count={6} />}

      {isError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          Failed to load articles for this category.
        </div>
      )}

      {!isLoading && !isError && articles.length === 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-12 text-center">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            No articles match your filter
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Try clearing your filter or check back soon as new stories are collected.
          </p>
        </div>
      )}

      {!isLoading && !isError && articles.length > 0 && (
        <>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {articles.map((article) => (
              <NewsCard key={article.id} article={article} variant="standard" />
            ))}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-6">
            <span className="text-xs text-[var(--text-muted)]">
              Showing {articles.length} of {data?.total ?? articles.length} articles
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={!data?.hasMore}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
