import { Link } from 'react-router-dom';
import { CATEGORIES } from '@techsphere/shared';

export function Footer() {
  return (
    <footer className="mt-10 sm:mt-16 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <div className="grid grid-cols-2 gap-6 sm:gap-8 lg:grid-cols-4">
          {/* Brand */}
          <div className="col-span-2 lg:col-span-1 space-y-2.5">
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
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Core Beats
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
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
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Engineering
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              {CATEGORIES.slice(6, 12).map((c) => (
                <li key={c.slug}>
                  <Link to={`/category/${c.slug}`} className="hover:text-[var(--text-primary)]">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Reader Tools & Legal */}
          <div className="col-span-2 lg:col-span-1">
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Reader &amp; Legal
            </h3>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-[var(--text-secondary)] lg:grid-cols-1">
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
                <Link to="/terms" className="hover:text-[var(--text-primary)]">
                  Terms &amp; Conditions
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="hover:text-[var(--text-primary)]">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/disclaimer" className="hover:text-[var(--text-primary)]">
                  AI &amp; Editorial Disclaimer
                </Link>
              </li>
              <li>
                <Link to="/contact" className="hover:text-[var(--text-primary)]">
                  Contact &amp; Takedowns
                </Link>
              </li>
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Copyright, attribution, or removal requests:{' '}
              <a
                href="mailto:ahireom30@gmail.com"
                className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                ahireom30@gmail.com
              </a>
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-center justify-between gap-2.5 border-t border-[var(--border-subtle)] pt-5 text-center text-xs text-[var(--text-muted)] sm:mt-10 sm:flex-row sm:pt-6 sm:text-start">
          <p>© {new Date().getFullYear()} TechSphere. All rights reserved.</p>
          <p className="font-semibold text-[var(--text-primary)]">Developed by Om Ahire</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link to="/terms" className="hover:text-[var(--text-primary)]">
              Terms
            </Link>
            <Link to="/privacy" className="hover:text-[var(--text-primary)]">
              Privacy
            </Link>
            <Link to="/disclaimer" className="hover:text-[var(--text-primary)]">
              Disclaimer
            </Link>
            <Link to="/contact" className="hover:text-[var(--text-primary)]">
              Contact
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
