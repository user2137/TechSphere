import {
  Article,
  DashboardStats,
  NewsSnapshot,
  NewsSource,
  PaginatedResponse,
  SystemLog,
  UserProfile,
} from '@techsphere/shared';

const API_BASE = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000/api' : '/api');
const SECONDARY_CACHE_PREFIX = 'techsphere_fallback_v1:';
const SNAPSHOT_URL = '/news-snapshot.json';

let inMemorySnapshot: { expiresAt: number; data: NewsSnapshot } | null = null;

function isValidNewsSnapshot(raw: unknown): raw is NewsSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Partial<NewsSnapshot>;
  if (s.schemaVersion !== 1 || !s.generatedAt || !Array.isArray(s.articles)) return false;
  if (s.articles.length === 0) return false;
  return s.articles.every(
    (a) =>
      Boolean(a && a.id && a.slug && a.originalTitle && a.originalUrl && a.status === 'published')
  );
}

async function fetchGlobalSnapshot(): Promise<NewsSnapshot | null> {
  const now = Date.now();
  if (inMemorySnapshot && inMemorySnapshot.expiresAt > now) {
    return inMemorySnapshot.data;
  }

  try {
    const res = await fetch(SNAPSHOT_URL);
    if (!res.ok) return null;
    const json: unknown = await res.json();
    if (!isValidNewsSnapshot(json)) return null;
    inMemorySnapshot = { expiresAt: now + 60_000, data: json };
    return json;
  } catch {
    return null;
  }
}

function querySnapshotArticles(
  snapshot: NewsSnapshot,
  options: ArticleQueryOptions
): PaginatedResponse<Article> {
  const { categorySlug, search, sort = 'latest', page = 1, pageSize = 12 } = options;
  let items = snapshot.articles.filter((a) => a.status === 'published');

  if (categorySlug && categorySlug !== 'all') {
    items = items.filter((a) => a.categorySlug === categorySlug);
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    items = items.filter(
      (a) =>
        a.originalTitle.toLowerCase().includes(q) ||
        a.aiSummary.toLowerCase().includes(q) ||
        a.sourceName.toLowerCase().includes(q) ||
        a.categoryName.toLowerCase().includes(q) ||
        a.keywords.some((k) => k.toLowerCase().includes(q)) ||
        a.entities.companies.some((c) => c.toLowerCase().includes(q)) ||
        a.entities.technologies.some((t) => t.toLowerCase().includes(q))
    );
  }

  const sorted = [...items];
  if (sort === 'trending') {
    const maxPublished = items.reduce((m, a) => Math.max(m, new Date(a.publishedAt).getTime()), 0);
    const score = (a: (typeof items)[number]) => {
      const ageHours = Math.max(0, (maxPublished - new Date(a.publishedAt).getTime()) / 3600000);
      const engagement = (a.views ?? 0) + (a.crossSourceCount ?? 1);
      const boost = a.isTrending ? 2 : 1;
      return (engagement * boost) / (ageHours + 2);
    };
    sorted.sort((a, b) => score(b) - score(a) || new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  } else if (sort === 'popular') {
    sorted.sort((a, b) => (b.views ?? 0) - (a.views ?? 0) || new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  } else {
    sorted.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  }

  const total = sorted.length;
  const start = (page - 1) * pageSize;
  return {
    items: sorted.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    hasMore: start + pageSize < total,
    isStale: true,
  };
}

function saveSecondaryFallback<T>(key: string, data: T): void {
  try {
    localStorage.setItem(
      `${SECONDARY_CACHE_PREFIX}${key}`,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // Ignore quota/storage errors in private browsing
  }
}

function readSecondaryFallback<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(`${SECONDARY_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: T };
    if (Date.now() - parsed.savedAt > 24 * 60 * 60 * 1000) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export interface ArticleQueryOptions {
  categorySlug?: string;
  search?: string;
  sort?: 'latest' | 'trending' | 'popular';
  page?: number;
  pageSize?: number;
}

async function resolveSnapshotOrLocalFallback(
  options: ArticleQueryOptions,
  queryString: string
): Promise<PaginatedResponse<Article> | null> {
  const snapshot = await fetchGlobalSnapshot();
  if (snapshot) {
    return querySnapshotArticles(snapshot, options);
  }
  const secondary = readSecondaryFallback<PaginatedResponse<Article>>(queryString);
  if (secondary && secondary.items.length > 0) {
    return { ...secondary, isStale: true };
  }
  return null;
}

export async function fetchArticles(
  options: ArticleQueryOptions = {}
): Promise<PaginatedResponse<Article>> {
  const params = new URLSearchParams();
  if (options.categorySlug && options.categorySlug !== 'all') {
    params.set('category', options.categorySlug);
  }
  if (options.search) params.set('search', options.search);
  if (options.sort) params.set('sort', options.sort);
  if (options.page) params.set('page', String(options.page));
  if (options.pageSize) params.set('pageSize', String(options.pageSize));

  const queryString = params.toString();
  try {
    const res = await fetch(`${API_BASE}/articles?${queryString}`);
    if (!res.ok) {
      const fallback = await resolveSnapshotOrLocalFallback(options, queryString);
      if (fallback) return fallback;
      throw new Error(`Failed to fetch articles (${res.status})`);
    }
    const payload = (await res.json()) as PaginatedResponse<Article>;
    const headerStale = res.headers.get('X-TechSphere-Stale') === '1';
    const finalPayload: PaginatedResponse<Article> = {
      ...payload,
      isStale: Boolean(payload.isStale || headerStale),
    };
    if (!finalPayload.isStale && finalPayload.items.length > 0) {
      saveSecondaryFallback(queryString, finalPayload);
    }
    return finalPayload;
  } catch (err) {
    const fallback = await resolveSnapshotOrLocalFallback(options, queryString);
    if (fallback) return fallback;
    throw err;
  }
}

export async function fetchArticleBySlug(slug: string): Promise<Article | null> {
  try {
    const res = await fetch(`${API_BASE}/articles/${encodeURIComponent(slug)}`);
    if (res.status === 404) return null;
    if (!res.ok) {
      const snapshot = await fetchGlobalSnapshot();
      const match = snapshot?.articles.find((a) => a.slug === slug);
      if (match) return match;
      throw new Error(`Failed to fetch article (${res.status})`);
    }
    const data = (await res.json()) as { article: Article };
    return data.article;
  } catch (err) {
    const snapshot = await fetchGlobalSnapshot();
    const match = snapshot?.articles.find((a) => a.slug === slug);
    if (match) return match;
    throw err;
  }
}

export async function adminLoginRequest(
  identifier: string,
  password: string,
  rememberMe: boolean
): Promise<{
  token: string;
  user: { uid: string; email: string; displayName: string; role: 'admin' };
}> {
  const res = await fetch(`${API_BASE}/auth/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, rememberMe }),
  });
  const data = (await res.json()) as {
    token?: string;
    user?: { uid: string; email: string; displayName: string; role: 'admin' };
    error?: string;
  };
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || 'Invalid credentials');
  }
  return { token: data.token, user: data.user };
}

export async function fetchRelatedArticles(article: Article, limit = 3): Promise<Article[]> {
  const res = await fetchArticles({ categorySlug: article.categorySlug, pageSize: limit + 2 });
  return res.items.filter((a) => a.id !== article.id).slice(0, limit);
}

export async function subscribeNewsletter(email: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${API_BASE}/newsletter/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Subscription failed.');
  }
  return {
    ok: true,
    message: data.message || 'Subscribed to TechSphere Daily Briefing.',
  };
}

// --- User Profile, Bookmarks & Reading History ---

export async function toggleBookmark(token: string, articleId: string): Promise<string[]> {
  const res = await fetch(`${API_BASE}/users/me/bookmarks/${encodeURIComponent(articleId)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to update bookmark');
  const data = (await res.json()) as { bookmarks: string[] };
  return data.bookmarks;
}

export async function fetchBookmarkedArticles(token: string): Promise<Article[]> {
  const res = await fetch(`${API_BASE}/users/me/bookmarks`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load bookmarks');
  const data = (await res.json()) as { articles: Article[] };
  return data.articles;
}

export async function recordReadingHistory(
  token: string,
  payload: { articleId: string; slug: string; title: string }
): Promise<void> {
  await fetch(`${API_BASE}/users/me/history`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
}

export async function updateUserPreferences(
  token: string,
  payload: { preferredLanguage?: string; preferredCategories?: string[]; displayName?: string }
): Promise<UserProfile> {
  const res = await fetch(`${API_BASE}/users/me/preferences`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to update preferences');
  const data = (await res.json()) as { profile: UserProfile };
  return data.profile;
}

// --- Admin API Helpers ---

async function adminFetch<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}/admin${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Admin request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function fetchAdminStats(token: string): Promise<DashboardStats> {
  const data = await adminFetch<{ stats: DashboardStats }>('/stats', token);
  return data.stats;
}

export async function fetchAdminAutomation(
  token: string,
  page = 1,
  pageSize = 20
): Promise<{
  aiQueue: Record<string, number>;
  failedJobs: { jobs: Record<string, unknown>[]; total: number; page: number; pageSize: number };
  gemini: Record<string, unknown>;
  replication: Record<string, unknown>;
}> {
  const data = await adminFetch<{ automation: unknown }>(
    `/automation?page=${page}&pageSize=${pageSize}`,
    token
  );
  return data.automation as never;
}

export interface GeminiProbeResult {
  ok: boolean;
  model: string;
  modelUsed?: string;
  attemptedModels: string[];
  attempts: { model: string; status: number | null; ok: boolean }[];
  httpStatus: number | null;
  fallbackAttempts: number;
  durationMs: number;
  timestamp: string;
  sanitizedError?: string;
  skipped?: string;
}

export interface BoundedBatchResult {
  perJob: { id: string; outcome: string }[];
  summary: Record<string, unknown>;
  capBefore: { count: number; remaining: number; counterAvailable: boolean } | null;
  capAfter: { count: number; remaining: number; counterAvailable: boolean } | null;
  skippedLockActive: boolean;
  skippedCircuitOpen: boolean;
  stoppedReason?: string;
}

export async function probeGemini(token: string): Promise<GeminiProbeResult> {
  const data = await adminFetch<{ probe: GeminiProbeResult }>('/gemini/probe', token, { method: 'POST' });
  return data.probe;
}

export async function runAiBatch(token: string, maxJobs: number): Promise<BoundedBatchResult> {
  const data = await adminFetch<{ result: BoundedBatchResult }>('/ai/run-batch', token, {
    method: 'POST',
    body: JSON.stringify({ maxJobs }),
  });
  return data.result;
}

export async function fetchAdminArticles(
  token: string,
  status = 'all'
): Promise<Article[]> {
  const data = await adminFetch<PaginatedResponse<Article>>(
    `/articles?status=${encodeURIComponent(status)}`,
    token
  );
  return data.items;
}

export async function updateAdminArticleStatus(
  token: string,
  id: string,
  payload: { status: Article['status']; isBreaking?: boolean; isFeatured?: boolean }
): Promise<Article> {
  const data = await adminFetch<{ article: Article }>(`/articles/${id}/status`, token, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.article;
}

export async function fetchAdminSources(token: string): Promise<NewsSource[]> {
  const data = await adminFetch<{ sources: NewsSource[] }>('/sources', token);
  return data.sources;
}

export async function toggleAdminSource(
  token: string,
  id: string,
  patch: { enabled?: boolean; trustedForAutoPublish?: boolean }
): Promise<NewsSource> {
  const data = await adminFetch<{ source: NewsSource }>(`/sources/${id}`, token, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data.source;
}

export async function triggerAdminCollection(token: string) {
  return adminFetch<{ result: Record<string, number> }>('/collect', token, {
    method: 'POST',
  });
}

export async function fetchAdminLogs(token: string): Promise<SystemLog[]> {
  const data = await adminFetch<{ logs: SystemLog[] }>('/logs', token);
  return data.logs;
}

export async function fetchAdminRetention(token: string): Promise<{
  retentionDays: number;
  lastCleanupAt?: string;
  nextScheduledCleanup?: string;
  expiredDetected: number;
  deletedPrimary: number;
  deletedSecondary: number;
  pendingRetries: number;
  lastError?: string;
  dryRun: boolean;
}> {
  const data = await adminFetch<{ retention: unknown }>('/retention', token);
  return data.retention as never;
}

export async function triggerAdminCleanup(
  token: string,
  opts: { dryRun?: boolean; retentionDays?: number; batchSize?: number } = {}
): Promise<{
  expiredDetected: number;
  deletedPrimary: number;
  deletedSecondary: number;
  pendingRetries: number;
  dryRun: boolean;
  lastError?: string;
}> {
  const data = await adminFetch<{ result: unknown }>(
    '/retention/run',
    token,
    { method: 'POST', body: JSON.stringify(opts) }
  );
  return data.result as never;
}
