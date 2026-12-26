import {
  Article,
  ArticleStatus,
  ArticleTranslation,
  DashboardStats,
  NewsSource,
  PaginatedResponse,
  UserProfile,
} from '@techsphere/shared';
import crypto from 'crypto';
import { FieldValue, Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { getDb, isFirebaseReady } from '../config/firebase';
import { DEFAULT_NEWS_SOURCES } from '../config/sources';
import { getRecentLogs, logEvent } from '../utils/logger';

const ARTICLES_COL = 'articles';
const SOURCES_COL = 'sources';
const USERS_COL = 'users';
const NEWSLETTER_COL = 'newsletter_subscribers';
const SYSTEM_STATE_COL = 'system_state';

const CACHE_TTL_MS = 60_000;
const STALE_FALLBACK_TTL_MS = 24 * 60 * 60 * 1000;

export interface AutomationState {
  lastSuccessfulIngestion?: string;
  lastIngestionResult?: Record<string, unknown>;
  lastAiProcessingAt?: string;
  lastAiResult?: Record<string, unknown>;
}

export interface FirestoreHealthStatus {
  initialized: boolean;
  reachable: boolean;
  latencyMs?: number;
  error?: string;
}

const memoryArticles = new Map<string, Article>();
const memorySources = new Map<string, NewsSource>(
  DEFAULT_NEWS_SOURCES.map((s) => [s.id, { ...s }])
);
const memoryUsers = new Map<string, UserProfile>();
const memoryNewsletter = new Set<string>();
const memoryAutomationState: AutomationState = {};
const memoryLocks = new Map<string, { ownerId: string; expiresAt: number }>();
let sourcesSyncedThisBoot = false;

export interface ArticleListParams {
  categorySlug?: string;
  search?: string;
  sort?: 'latest' | 'trending' | 'popular';
  status?: ArticleStatus | 'all';
  page?: number;
  pageSize?: number;
}

function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const msg = err instanceof Error ? err.message : String(err);
  return code === 9 || msg.toLowerCase().includes('requires an index');
}

export function sanitizeFirestoreError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.toLowerCase().includes('resource_exhausted') || msg.toLowerCase().includes('quota')) {
    return 'Firestore quota exceeded';
  }
  if (msg.toLowerCase().includes('permission_denied')) {
    return 'Firestore permission denied';
  }
  return msg.split('\n')[0].slice(0, 160);
}

class ArticleRepository {
  private aiCallsToday = 0;
  private listCache = new Map<string, { expiresAt: number; value: PaginatedResponse<Article> }>();
  private lastGoodListCache = new Map<
    string,
    { expiresAt: number; value: PaginatedResponse<Article> }
  >();
  private slugCache = new Map<string, { expiresAt: number; value: Article }>();
  private lastGoodSlugCache = new Map<string, { expiresAt: number; value: Article }>();
  private cursorCache = new Map<string, { expiresAt: number; doc: QueryDocumentSnapshot }>();
  private sourcesCache: { expiresAt: number; value: NewsSource[] } | null = null;
  private dedupCache: { expiresAt: number; value: Article[] } | null = null;

  incrementAiCalls(count = 1): void {
    this.aiCallsToday += count;
  }

  invalidateArticleCaches(): void {
    this.listCache.clear();
    this.slugCache.clear();
    this.cursorCache.clear();
    this.dedupCache = null;
  }

  invalidateSourcesCache(): void {
    this.sourcesCache = null;
  }

  private buildBaseQuery(
    db: FirebaseFirestore.Firestore,
    status: ArticleStatus | 'all',
    categorySlug?: string
  ): Query {
    let q: Query = db.collection(ARTICLES_COL);
    if (status !== 'all') {
      q = q.where('status', '==', status);
    }
    if (categorySlug && categorySlug !== 'all') {
      q = q.where('categorySlug', '==', categorySlug);
    }
    return q;
  }

  private applySort(q: Query, sort: 'latest' | 'trending' | 'popular'): Query {
    if (sort === 'popular') {
      return q.orderBy('views', 'desc');
    }
    if (sort === 'trending') {
      return q.orderBy('isTrending', 'desc').orderBy('views', 'desc');
    }
    return q.orderBy('publishedAt', 'desc');
  }

  private filterAndSortInMemory(
    sourceItems: Article[],
    params: {
      status: ArticleStatus | 'all';
      categorySlug?: string;
      search?: string;
      sort: 'latest' | 'trending' | 'popular';
    }
  ): Article[] {
    let items = sourceItems;
    if (params.status !== 'all') {
      items = items.filter((a) => a.status === params.status);
    }
    if (params.categorySlug && params.categorySlug !== 'all') {
      items = items.filter((a) => a.categorySlug === params.categorySlug);
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim().toLowerCase();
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
    if (params.sort === 'trending') {
      sorted.sort((a, b) => Number(b.isTrending) - Number(a.isTrending) || b.views - a.views);
    } else if (params.sort === 'popular') {
      sorted.sort((a, b) => b.views - a.views);
    } else {
      sorted.sort(
        (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    }
    return sorted;
  }

  async listArticles(params: ArticleListParams = {}): Promise<PaginatedResponse<Article>> {
    const {
      categorySlug,
      search,
      sort = 'latest',
      status = 'published',
      page = 1,
      pageSize = 12,
    } = params;

    const normalizedSearch = search?.trim() ?? '';
    const cacheKey = `${status}:${categorySlug || 'all'}:${sort}:${normalizedSearch}:${page}:${pageSize}`;
    const now = Date.now();
    const cached = this.listCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const db = getDb();
    let result: PaginatedResponse<Article>;

    if (db) {
      try {
        if (normalizedSearch) {
          // Narrow by status/category in Firestore first, capped at 150 docs instead of 1200
          let snap;
          try {
            const base = this.buildBaseQuery(db, status, categorySlug)
              .orderBy('publishedAt', 'desc')
              .limit(150);
            snap = await base.get();
          } catch (err) {
            if (!isMissingIndexError(err)) throw err;
            logEvent('warn', 'api', 'Missing Firestore index for search query; falling back to single-field query.');
            snap = await db.collection(ARTICLES_COL).orderBy('publishedAt', 'desc').limit(150).get();
          }

          const filtered = this.filterAndSortInMemory(
            snap.docs.map((d) => d.data() as Article),
            { status, categorySlug, search: normalizedSearch, sort }
          );
          const total = filtered.length;
          const start = (page - 1) * pageSize;
          result = {
            items: filtered.slice(start, start + pageSize),
            total,
            page,
            pageSize,
            hasMore: start + pageSize < total,
          };
        } else {
          try {
            const base = this.buildBaseQuery(db, status, categorySlug);
            const ordered = this.applySort(base, sort);
            const countPromise = base.count().get();

            const filterKey = `${status}:${categorySlug || 'all'}:${sort}`;
            let docsSnap;

            if (page <= 1) {
              docsSnap = await ordered.limit(pageSize).get();
            } else {
              const prevCursorKey = `${filterKey}:${page - 1}:${pageSize}`;
              const cachedCursor = this.cursorCache.get(prevCursorKey);
              let startAfterDoc =
                cachedCursor && cachedCursor.expiresAt > now ? cachedCursor.doc : undefined;

              if (!startAfterDoc) {
                const offsetCount = (page - 1) * pageSize;
                const skipSnap = await ordered.select('publishedAt').limit(offsetCount).get();
                startAfterDoc = skipSnap.docs[skipSnap.docs.length - 1];
              }

              if (startAfterDoc) {
                docsSnap = await ordered.startAfter(startAfterDoc).limit(pageSize).get();
              } else {
                docsSnap = await ordered.limit(0).get();
              }
            }

            const total = (await countPromise).data().count;
            const items = docsSnap.docs.map((doc) => doc.data() as Article);
            if (docsSnap.docs.length > 0) {
              this.cursorCache.set(`${filterKey}:${page}:${pageSize}`, {
                expiresAt: now + CACHE_TTL_MS,
                doc: docsSnap.docs[docsSnap.docs.length - 1],
              });
            }

            result = {
              items,
              total,
              page,
              pageSize,
              hasMore: (page - 1) * pageSize + items.length < total,
            };
          } catch (err) {
            if (!isMissingIndexError(err)) throw err;
            logEvent('warn', 'api', 'Missing Firestore composite index; using bounded fallback query.', {
              status,
              categorySlug: categorySlug || 'all',
              sort,
            });
            const fallbackSnap = await db
              .collection(ARTICLES_COL)
              .orderBy('publishedAt', 'desc')
              .limit(120)
              .get();
            const filtered = this.filterAndSortInMemory(
              fallbackSnap.docs.map((d) => d.data() as Article),
              { status, categorySlug, sort }
            );
            const total = filtered.length;
            const start = (page - 1) * pageSize;
            result = {
              items: filtered.slice(start, start + pageSize),
              total,
              page,
              pageSize,
              hasMore: start + pageSize < total,
            };
          }
        }
      } catch (err) {
        const lastGood = this.lastGoodListCache.get(cacheKey);
        if (lastGood && lastGood.expiresAt > now) {
          logEvent('warn', 'api', 'Serving warm stale article list after Firestore read error', {
            error: sanitizeFirestoreError(err),
          });
          return { ...lastGood.value, isStale: true };
        }
        throw err;
      }
    } else {
      const filtered = this.filterAndSortInMemory(Array.from(memoryArticles.values()), {
        status,
        categorySlug,
        search: normalizedSearch,
        sort,
      });
      const total = filtered.length;
      const start = (page - 1) * pageSize;
      result = {
        items: filtered.slice(start, start + pageSize),
        total,
        page,
        pageSize,
        hasMore: start + pageSize < total,
      };
    }

    this.listCache.set(cacheKey, { expiresAt: now + CACHE_TTL_MS, value: result });
    this.lastGoodListCache.set(cacheKey, {
      expiresAt: now + STALE_FALLBACK_TTL_MS,
      value: result,
    });
    return result;
  }

  async getAllPublishedForDedup(): Promise<Article[]> {
    const now = Date.now();
    if (this.dedupCache && this.dedupCache.expiresAt > now) {
      return [...this.dedupCache.value];
    }

    const db = getDb();
    let items: Article[];
    if (db) {
      const snap = await db
        .collection(ARTICLES_COL)
        .orderBy('collectedAt', 'desc')
        .limit(200)
        .get();
      items = snap.docs.map((d) => d.data() as Article);
    } else {
      items = Array.from(memoryArticles.values());
    }

    this.dedupCache = { expiresAt: now + CACHE_TTL_MS, value: items };
    return [...items];
  }

  async getBySlug(slug: string): Promise<Article | null> {
    const now = Date.now();
    const cached = this.slugCache.get(slug);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const db = getDb();
    if (db) {
      try {
        const snap = await db.collection(ARTICLES_COL).where('slug', '==', slug).limit(1).get();
        if (snap.empty) return null;
        const found = snap.docs[0].data() as Article;
        this.slugCache.set(slug, { expiresAt: now + CACHE_TTL_MS, value: found });
        this.lastGoodSlugCache.set(slug, { expiresAt: now + STALE_FALLBACK_TTL_MS, value: found });
        return found;
      } catch (err) {
        const lastGood = this.lastGoodSlugCache.get(slug);
        if (lastGood && lastGood.expiresAt > now) {
          return lastGood.value;
        }
        throw err;
      }
    }
    for (const article of memoryArticles.values()) {
      if (article.slug === slug) return article;
    }
    return null;
  }

  async getById(id: string): Promise<Article | null> {
    const mem = memoryArticles.get(id);
    const db = getDb();
    if (db) {
      const doc = await db.collection(ARTICLES_COL).doc(id).get();
      return doc.exists ? (doc.data() as Article) : null;
    }
    return mem ?? null;
  }

  async getByCanonicalUrl(canonicalUrl: string): Promise<Article | null> {
    const deterministicId = crypto
      .createHash('sha256')
      .update(canonicalUrl)
      .digest('hex')
      .slice(0, 20);

    const memMatch = memoryArticles.get(deterministicId);
    if (memMatch) return memMatch;

    const db = getDb();
    if (db) {
      // Direct O(1) document lookup first
      const directDoc = await db.collection(ARTICLES_COL).doc(deterministicId).get();
      if (directDoc.exists) {
        const data = directDoc.data() as Article;
        memoryArticles.set(data.id, data);
        return data;
      }

      const snap = await db
        .collection(ARTICLES_COL)
        .where('canonicalUrl', '==', canonicalUrl)
        .limit(1)
        .get();
      if (snap.empty) return null;
      const found = snap.docs[0].data() as Article;
      memoryArticles.set(found.id, found);
      return found;
    }

    for (const article of memoryArticles.values()) {
      if (article.canonicalUrl === canonicalUrl) return article;
    }
    return null;
  }

  async saveArticle(article: Article): Promise<Article> {
    const db = getDb();
    if (db) {
      await db.collection(ARTICLES_COL).doc(article.id).set(article, { merge: true });
    }
    memoryArticles.set(article.id, article);
    this.invalidateArticleCaches();
    return article;
  }

  async updateArticle(id: string, patch: Partial<Article>): Promise<Article | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    const updated: Article = { ...existing, ...patch };
    return this.saveArticle(updated);
  }

  async saveTranslation(
    articleId: string,
    translation: ArticleTranslation
  ): Promise<Article | null> {
    const existing = await this.getById(articleId);
    if (!existing) return null;

    const availableLanguages = Array.from(
      new Set([...(existing.availableLanguages ?? ['en']), translation.languageCode])
    );

    const translations = {
      ...(existing.translations ?? {}),
      [translation.languageCode]: translation,
    };

    return this.saveArticle({
      ...existing,
      availableLanguages,
      translations,
    });
  }

  async incrementViews(id: string): Promise<void> {
    const db = getDb();
    if (db) {
      await db.collection(ARTICLES_COL).doc(id).update({ views: FieldValue.increment(1) });
      return;
    }
    const existing = await this.getById(id);
    if (!existing) return;
    await this.updateArticle(id, { views: (existing.views ?? 0) + 1 });
  }

  async listSources(): Promise<NewsSource[]> {
    const now = Date.now();
    if (this.sourcesCache && this.sourcesCache.expiresAt > now) {
      return this.sourcesCache.value;
    }

    const db = getDb();
    if (db) {
      const snap = await db.collection(SOURCES_COL).get();
      let result: NewsSource[];
      if (snap.empty) {
        await Promise.all(
          DEFAULT_NEWS_SOURCES.map((s) => db.collection(SOURCES_COL).doc(s.id).set(s))
        );
        sourcesSyncedThisBoot = true;
        result = DEFAULT_NEWS_SOURCES;
      } else {
        const existing = snap.docs.map((d) => d.data() as NewsSource);
        if (!sourcesSyncedThisBoot) {
          sourcesSyncedThisBoot = true;
          const existingIds = new Set(existing.map((s) => s.id));
          const missing = DEFAULT_NEWS_SOURCES.filter((s) => !existingIds.has(s.id));
          if (missing.length > 0) {
            await Promise.all(
              missing.map((s) => db.collection(SOURCES_COL).doc(s.id).set(s, { merge: true }))
            );
            result = [...existing, ...missing];
          } else {
            result = existing;
          }
        } else {
          result = existing;
        }
      }
      this.sourcesCache = { expiresAt: now + CACHE_TTL_MS, value: result };
      return result;
    }
    return Array.from(memorySources.values());
  }

  async checkFirestoreHealth(): Promise<FirestoreHealthStatus> {
    const initialized = isFirebaseReady();
    const db = getDb();
    if (!initialized || !db) {
      return {
        initialized,
        reachable: false,
        error: initialized ? 'Firestore client unavailable' : 'Firebase Admin not initialized',
      };
    }

    const start = Date.now();
    try {
      await db.collection(SYSTEM_STATE_COL).doc('automation').get();
      return {
        initialized: true,
        reachable: true,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        initialized: true,
        reachable: false,
        latencyMs: Date.now() - start,
        error: sanitizeFirestoreError(err),
      };
    }
  }

  async recordAutomationRun(
    kind: 'ingestion' | 'ai',
    summary: Record<string, unknown>
  ): Promise<void> {
    const now = new Date().toISOString();
    const patch: AutomationState =
      kind === 'ingestion'
        ? { lastSuccessfulIngestion: now, lastIngestionResult: summary }
        : { lastAiProcessingAt: now, lastAiResult: summary };

    Object.assign(memoryAutomationState, patch);
    const db = getDb();
    if (db) {
      await db.collection(SYSTEM_STATE_COL).doc('automation').set(patch, { merge: true });
    }
  }

  async getAutomationState(): Promise<AutomationState> {
    const db = getDb();
    if (db) {
      const doc = await db.collection(SYSTEM_STATE_COL).doc('automation').get();
      if (doc.exists) {
        return doc.data() as AutomationState;
      }
    }
    return { ...memoryAutomationState };
  }

  async acquireAutomationLock(lockName: string, ttlMs: number, ownerId: string): Promise<boolean> {
    const now = Date.now();
    const expiresAt = now + ttlMs;
    const db = getDb();

    if (db) {
      const ref = db.collection(SYSTEM_STATE_COL).doc(`lock_${lockName}`);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          const data = snap.data() as { ownerId?: string; expiresAt?: number };
          if (data.expiresAt && data.expiresAt > now && data.ownerId !== ownerId) {
            return false;
          }
        }
        tx.set(ref, { ownerId, expiresAt, acquiredAt: new Date(now).toISOString() });
        return true;
      });
    }

    const existing = memoryLocks.get(lockName);
    if (existing && existing.expiresAt > now && existing.ownerId !== ownerId) {
      return false;
    }
    memoryLocks.set(lockName, { ownerId, expiresAt });
    return true;
  }

  async releaseAutomationLock(lockName: string, ownerId: string): Promise<void> {
    const db = getDb();
    if (db) {
      const ref = db.collection(SYSTEM_STATE_COL).doc(`lock_${lockName}`);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists && (snap.data() as { ownerId?: string }).ownerId === ownerId) {
          tx.delete(ref);
        }
      });
      return;
    }
    const existing = memoryLocks.get(lockName);
    if (existing && existing.ownerId === ownerId) {
      memoryLocks.delete(lockName);
    }
  }

  async saveSource(source: NewsSource): Promise<NewsSource> {
    const db = getDb();
    if (db) {
      await db.collection(SOURCES_COL).doc(source.id).set(source, { merge: true });
    }
    memorySources.set(source.id, source);
    this.invalidateSourcesCache();
    return source;
  }

  async deleteSource(id: string): Promise<void> {
    const db = getDb();
    if (db) {
      await db.collection(SOURCES_COL).doc(id).delete();
    }
    memorySources.delete(id);
    this.invalidateSourcesCache();
  }

  async getUserProfile(uid: string): Promise<UserProfile | null> {
    const db = getDb();
    if (db) {
      const doc = await db.collection(USERS_COL).doc(uid).get();
      return doc.exists ? (doc.data() as UserProfile) : null;
    }
    return memoryUsers.get(uid) ?? null;
  }

  async upsertUserProfile(profile: UserProfile): Promise<UserProfile> {
    const db = getDb();
    if (db) {
      await db.collection(USERS_COL).doc(profile.uid).set(profile, { merge: true });
    }
    memoryUsers.set(profile.uid, profile);
    return profile;
  }

  async subscribeNewsletter(email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    const db = getDb();
    if (db) {
      await db.collection(NEWSLETTER_COL).doc(normalized).set({
        email: normalized,
        subscribedAt: new Date().toISOString(),
      });
    }
    memoryNewsletter.add(normalized);
  }

  async getDashboardStats(): Promise<DashboardStats> {
    const db = getDb();
    const sources = await this.listSources();
    const logs = getRecentLogs(200);
    const cutoff = Date.now() - 24 * 3600 * 1000;
    const automation = await this.getAutomationState();

    let totalArticles = 0;
    let publishedArticles = 0;
    let pendingArticles = 0;
    let rejectedArticles = 0;
    let translationsCached = 0;

    if (db) {
      const articlesRef = db.collection(ARTICLES_COL);
      const [totalAgg, pubAgg, pendAgg, rejAgg] = await Promise.all([
        articlesRef.count().get(),
        articlesRef.where('status', '==', 'published').count().get(),
        articlesRef.where('status', '==', 'pending_review').count().get(),
        articlesRef.where('status', '==', 'rejected').count().get(),
      ]);
      totalArticles = totalAgg.data().count;
      publishedArticles = pubAgg.data().count;
      pendingArticles = pendAgg.data().count;
      rejectedArticles = rejAgg.data().count;
    } else {
      const items = Array.from(memoryArticles.values());
      totalArticles = items.length;
      publishedArticles = items.filter((a) => a.status === 'published').length;
      pendingArticles = items.filter((a) => a.status === 'pending_review').length;
      rejectedArticles = items.filter((a) => a.status === 'rejected').length;
      for (const a of items) {
        translationsCached += Object.keys(a.translations ?? {}).length;
      }
    }

    return {
      totalArticles,
      publishedArticles,
      pendingArticles,
      rejectedArticles,
      activeSources: sources.filter((s) => s.enabled).length,
      totalSources: sources.length,
      successfulSources: sources.filter((s) => s.enabled && s.lastStatus === 'ok').length,
      failedSources: sources.filter((s) => s.enabled && s.lastStatus === 'error').length,
      translationsCached,
      failedJobs24h: logs.filter(
        (l) => l.level === 'error' && new Date(l.createdAt).getTime() >= cutoff
      ).length,
      aiCallsToday: this.aiCallsToday,
      automation: {
        lastSuccessfulIngestion: automation.lastSuccessfulIngestion,
        lastAiProcessingAt: automation.lastAiProcessingAt,
      },
    };
  }
}

export const articleRepository = new ArticleRepository();
