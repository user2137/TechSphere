import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { CategoryPage } from './pages/CategoryPage';
const NewsDetailPage = lazy(() => import('./pages/NewsDetailPage').then((m) => ({ default: m.NewsDetailPage })));
const SearchPage = lazy(() => import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const BookmarksPage = lazy(() => import('./pages/BookmarksPage').then((m) => ({ default: m.BookmarksPage })));
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const LegalPage = lazy(() => import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })));

function CategoryRoute() {
  const { slug } = useParams();
  return <CategoryPage key={slug} />; // reset page/filter per category
}

function HomeOnlyFooter() {
  const { pathname } = useLocation();
  return pathname === '/' ? <Footer /> : null;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 15,
      refetchInterval: 1000 * 60 * 20,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <div className="flex min-h-dvh w-full flex-col bg-[var(--bg-primary)] pb-[env(safe-area-inset-bottom)] text-[var(--text-primary)] transition-colors duration-200">
                <Navbar />
                <div className="flex-1">
                  <Suspense fallback={<div className="p-8 text-center text-sm">Loading…</div>}>
                  <Routes>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/category/:slug" element={<CategoryRoute />} />
                    <Route path="/news/:slug" element={<NewsDetailPage />} />
                    <Route path="/search" element={<SearchPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/bookmarks" element={<BookmarksPage />} />
                    <Route path="/account" element={<BookmarksPage />} />
                    <Route path="/admin" element={<AdminPage />} />
                    <Route path="/terms" element={<LegalPage type="terms" />} />
                    <Route path="/privacy" element={<LegalPage type="privacy" />} />
                    <Route path="/disclaimer" element={<LegalPage type="disclaimer" />} />
                    <Route path="/contact" element={<LegalPage type="contact" />} />
                  </Routes>
                  </Suspense>
                </div>
                <HomeOnlyFooter />
              </div>
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
