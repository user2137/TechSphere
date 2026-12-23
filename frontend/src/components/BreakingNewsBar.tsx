import { Link } from 'react-router-dom';
import { Radio, ArrowUpRight } from 'lucide-react';
import { Article } from '@techsphere/shared';

interface BreakingNewsBarProps {
  articles: Article[];
}

export function BreakingNewsBar({ articles }: BreakingNewsBarProps) {
  const breaking = articles.filter((a) => a.isBreaking);
  if (breaking.length === 0) return null;

  const lead = breaking[0];

  return (
    <div className="border-b border-red-200 bg-red-50/90 dark:border-red-950 dark:bg-red-950/30">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
            <Radio className="h-3 w-3 animate-pulse" />
            Breaking
          </span>
          <Link
            to={`/news/${lead.slug}`}
            className="truncate text-xs sm:text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100"
          >
            {lead.originalTitle}
          </Link>
        </div>
        <Link
          to={`/news/${lead.slug}`}
          className="hidden sm:inline-flex shrink-0 items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800 dark:text-red-300"
        >
          <span>{lead.sourceName}</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
