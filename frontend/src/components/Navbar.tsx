import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Search, Sun, Moon, Menu, X, Bookmark, User } from 'lucide-react';
import { CATEGORIES } from '@techsphere/shared';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

export function Navbar() {
  const { theme, toggleTheme } = useTheme();
  const { isAuthenticated, profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      setMobileMenuOpen(false);
    }
  };

  return (
    <>
      {/* Opaque safe-area fill so iOS Safari cutout/status bar always matches active theme */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[env(safe-area-inset-top)] bg-[var(--bg-secondary)]"
      />
      <header
        ref={headerRef}
        className="sticky top-0 z-50 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] pt-[env(safe-area-inset-top)]"
      >
      {/* Top Utility & Brand Bar */}
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-2.5 sm:gap-4 sm:px-6 sm:py-3 lg:px-8">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex items-center justify-center rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] lg:hidden"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <Link to="/" className="flex items-center gap-2.5 group">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 font-bold text-lg tracking-tight">
              TS
            </div>
            <div className="leading-tight">
              <span className="block text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
                TechSphere
              </span>
              <span className="hidden sm:block text-[10px] font-medium uppercase tracking-widest text-[var(--text-muted)]">
                Global Technology News
              </span>
            </div>
          </Link>
        </div>

        {/* Desktop Global Search */}
        <form
          onSubmit={handleSearch}
          className="hidden md:flex flex-1 max-w-md items-center relative"
        >
          <Search className="pointer-events-none absolute start-3 h-4 w-4 text-[var(--text-muted)]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search AI, cybersecurity, startups, chips..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-2 ps-9 pe-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
        </form>

        {/* Right Controls (No public Admin links, English-only) */}
        <div className="flex items-center gap-2">
          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] transition-colors"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Bookmarks */}
          <Link
            to="/bookmarks"
            className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] transition-colors"
            title="Saved Bookmarks"
          >
            <Bookmark className="h-4 w-4" />
          </Link>

          {/* Unified Sign In / Profile */}
          <Link
            to={isAuthenticated ? '/bookmarks' : '/login'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors"
          >
            <User className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            <span className="hidden sm:inline">
              {isAuthenticated ? profile?.displayName?.split(' ')[0] || 'Account' : 'Sign In'}
            </span>
          </Link>
        </div>
      </div>

      {/* Category Navigation Strip (3-per-row swipeable on mobile with edge gap, single-line on desktop) */}
      <nav
        aria-label="Primary categories"
        className="border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar swipe-rail py-2 sm:items-center sm:gap-1.5">
            <Link
              to="/"
              className={`flex w-[calc((100%-1rem)/3)] shrink-0 snap-start items-center justify-center rounded-lg px-2 py-1.5 text-center text-[11px] font-semibold leading-tight transition-colors sm:w-auto sm:rounded-md sm:px-2.5 sm:py-1 sm:text-xs sm:whitespace-nowrap ${
                location.pathname === '/'
                  ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              Top Stories
            </Link>
            {CATEGORIES.map((cat) => {
              const active = location.pathname === `/category/${cat.slug}`;
              return (
                <Link
                  key={cat.slug}
                  to={`/category/${cat.slug}`}
                  className={`flex w-[calc((100%-1rem)/3)] shrink-0 snap-start items-center justify-center rounded-lg px-2 py-1.5 text-center text-[11px] font-medium leading-tight transition-colors sm:w-auto sm:rounded-md sm:px-2.5 sm:py-1 sm:text-xs sm:whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white font-semibold dark:bg-sky-500 dark:text-slate-950'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {cat.name}
                </Link>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-4 lg:hidden">
          <form onSubmit={handleSearch} className="mb-4 relative">
            <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search TechSphere..."
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] py-2 ps-9 pe-4 text-sm text-[var(--text-primary)]"
            />
          </form>

          <div className="grid grid-cols-2 gap-1.5">
            {CATEGORIES.map((cat) => (
              <Link
                key={cat.slug}
                to={`/category/${cat.slug}`}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
              >
                {cat.name}
              </Link>
            ))}
          </div>

          <div className="mt-4 space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex w-full items-center justify-between px-2.5">
              <Link
                to="/bookmarks"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 text-xs font-medium text-[var(--text-primary)] hover:underline"
              >
                Bookmarks
              </Link>
              <Link
                to={isAuthenticated ? '/bookmarks' : '/login'}
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
              >
                {isAuthenticated ? 'My Account' : 'Sign In'}
              </Link>
            </div>
            <div className="flex w-full items-center justify-between px-2.5 text-[11px] text-[var(--text-muted)]">
              <Link
                to="/contact"
                onClick={() => setMobileMenuOpen(false)}
                className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                Contact
              </Link>
              <Link
                to="/terms"
                onClick={() => setMobileMenuOpen(false)}
                className="hover:text-[var(--text-primary)]"
              >
                Terms
              </Link>
              <Link
                to="/privacy"
                onClick={() => setMobileMenuOpen(false)}
                className="hover:text-[var(--text-primary)]"
              >
                Privacy
              </Link>
              <Link
                to="/disclaimer"
                onClick={() => setMobileMenuOpen(false)}
                className="hover:text-[var(--text-primary)]"
              >
                Disclaimer
              </Link>
            </div>
          </div>

          <p className="mt-3 border-t border-[var(--border-subtle)] pt-2.5 text-center text-[11px] font-semibold text-[var(--text-secondary)]">
            Developed by Om Ahire
          </p>
        </div>
      )}
      </header>
    </>
  );
}
