import { Link } from 'react-router-dom';
import { CATEGORIES } from '@techsphere/shared';

export function Footer() {
  return (
    <footer className="mt-16 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 font-bold text-sm">
                TS
              </div>
              <span className="text-base font-extrabold tracking-tight text-[var(--text-primary)]">
                TechSphere
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Global technology news aggregation with concise AI editorial reports and direct
              attribution to original publishers.
            </p>
          </div>

          {/* Core Categories */}
          <div>
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Core Beats
            </h3>
            <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
              {CATEGORIES.slice(0, 6).map((c) => (
                <li key={c.slug}>
                  <Link to={`/category/${c.slug}`} className="hover:text-[var(--text-primary)]">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* More Categories */}
          <div>
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Engineering &amp; Frontier
            </h3>
            <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
              {CATEGORIES.slice(6, 12).map((c) => (
                <li key={c.slug}>
                  <Link to={`/category/${c.slug}`} className="hover:text-[var(--text-primary)]">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Platform & Editorial */}
          <div>
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Reader Tools
            </h3>
            <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
              <li>
                <Link to="/search" className="hover:text-[var(--text-primary)]">
                  Global Search
                </Link>
              </li>
              <li>
                <Link to="/bookmarks" className="hover:text-[var(--text-primary)]">
                  Saved Bookmarks
                </Link>
              </li>
              <li>
                <Link to="/login" className="hover:text-[var(--text-primary)]">
                  Sign In / Register
                </Link>
              </li>
            </ul>
            <p className="mt-4 text-[11px] leading-relaxed text-[var(--text-muted)]">
              AI-generated reports are clearly labeled and always link back to the original
              publisher&apos;s full reporting.
            </p>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-6 text-xs text-[var(--text-muted)] sm:flex-row">
          <p>© {new Date().getFullYear()} TechSphere. All rights reserved.</p>
          <p className="font-medium text-[var(--text-secondary)]">Developed by Om Ahire</p>
          <p>Trusted global technology journalism.</p>
        </div>
      </div>
    </footer>
  );
}
