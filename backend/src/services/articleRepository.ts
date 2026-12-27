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
import { env } from '../config/env';
import {
  getDb,
  getSecondaryDb,
  isFirebaseReady,
  isSecondaryFirebaseReady,
} from '../config/firebase';
import { DEFAULT_NEWS_SOURCES } from '../config/sources';
import { getRecentLogs, logEvent } from '../utils/logger';
import {
  DbRole,
  isEligibleFailoverError,
  newsDbCoordinator,
  sanitizeFirestoreError,
} from './newsDbCoordinator';
import { replicationService } from './replicationService';

export { isEligibleFailoverError, sanitizeFirestoreError };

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

  isPrimaryInCooldown(): boolean {
    return newsDbCoordinator.isPrimaryInCooldown();
  }

  private tripPrimaryCooldown(err: unknown): void {
    newsDbCoordinator.tripCooldown('primary', err);
  }

  private resetPrimaryCooldown(): void {
    newsDbCoordinator.recordSuccess('primary');
  }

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

    if (params.status === 'published' && params.sort === 'trending') {
      // No eligibility filter: all published articles are eligible for Trending,
      // ranked by a transparent recency-weighted score (see sort below).
    }

    const sorted = [...items];
    if (params.sort === 'trending') {
      const maxPublished = items.reduce(
        (m, a) => Math.max(m, new Date(a.publishedAt).getTime()),
        0
      );
      const score = (a: Article): number => {
        const ageHours = Math.max(0, (maxPublished - new Date(a.publishedAt).getTime()) / 3600000);
        const engagement = (a.views ?? 0) + (a.crossSourceCount ?? 1);
        const boost = a.isTrending ? 2 : 1;
        return (engagement * boost) / (ageHours + 2);
      };
      sorted.sort(
        (a, b) =>
          score(b) - score(a) ||
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    } else if (params.sort === 'popular') {
      sorted.sort(
        (a, b) =>
          (b.views ?? 0) - (a.views ?? 0) ||
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    } else {
      sorted.sort(
        (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    }
    return sorted;
  }

  private async executeListQuery(
    db: FirebaseFirestore.Firestore,
    params: {
      status: ArticleStatus | 'all';
      categorySlug?: string;
      sort: 'latest' | 'trending' | 'popular';
      normalizedSearch: string;
      page: number;
      pageSize: number;
      now: number;
      useCursorCache: boolean;
    }
  ): Promise<PaginatedResponse<Article>> {
    const { status, categorySlug, sort, normalizedSearch, page, pageSize, now, useCursorCache } =
      params;

    if (normalizedSearch) {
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
      return {
        items: filtered.slice(start, start + pageSize),
        total,
        page,
        pageSize,
        hasMore: start + pageSize < total,
      };
    }

    try {
      const base = this.buildBaseQuery(db, status, categorySlug);
      const filterKey = `${status}:${categorySlug || 'all'}:${sort}`;
      const isPopularitySort = sort === 'popular' || sort === 'trending';

      if (isPopularitySort) {
        // Popularity metrics (views / isTrending) may be missing or zero. Firestore
        // orderBy/where on those fields silently drops documents lacking the field,
        // which emptied the Popular tab and broke tab-independent totals. Fetch a
        // bounded window ordered by publishedAt, then re-sort and paginate in
        // memory so zero-view/missing-metric articles stay eligible.
        const bound = Math.max(500, page * pageSize);
        const [countSnap, docsSnap] = await Promise.all([
          base.count().get(),
          base.orderBy('publishedAt', 'desc').limit(bound).get(),
        ]);
        const total = countSnap.data().count;
        const allItems = docsSnap.docs.map((doc) => doc.data() as Article);
        const filtered = this.filterAndSortInMemory(allItems, {
          status,
          categorySlug,
          search: '',
          sort,
        });
        const start = (page - 1) * pageSize;
        const items = filtered.slice(start, start + pageSize);
        return {
          items,
          total,
          page,
          pageSize,
          hasMore: start + items.length < total,
        };
      }

      const ordered = this.applySort(base, sort);
      const getDocsSnap = async () => {
        if (page <= 1) {
          return ordered.limit(pageSize).get();
        }
        const prevCursorKey = `${filterKey}:${page - 1}:${pageSize}`;
        const cachedCursor = useCursorCache ? this.cursorCache.get(prevCursorKey) : undefined;
        let startAfterDoc =
          cachedCursor && cachedCursor.expiresAt > now ? cachedCursor.doc : undefined;

        if (!startAfterDoc) {
          const offsetCount = (page - 1) * pageSize;
          const skipSnap = await ordered.select('publishedAt').limit(offsetCount).get();
          startAfterDoc = skipSnap.docs[skipSnap.docs.length - 1];
        }

        if (startAfterDoc) {
          return ordered.startAfter(startAfterDoc).limit(pageSize).get();
        }
        return ordered.limit(0).get();
      };

      const [countSnap, docsSnap] = await Promise.all([base.count().get(), getDocsSnap()]);
      const total = countSnap.data().count;
      const items = docsSnap.docs.map((doc) => doc.data() as Article);
      if (useCursorCache && docsSnap.docs.length > 0) {
        this.cursorCache.set(`${filterKey}:${page}:${pageSize}`, {
          expiresAt: now + CACHE_TTL_MS,
          doc: docsSnap.docs[docsSnap.docs.length - 1],
        });
      }

      return {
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
      return {
        items: filtered.slice(start, start + pageSize),
        total,
        page,
        pageSize,
        hasMore: start + pageSize < total,
      };
    }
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
      return { ...cached.value, servingSource: 'cache' };
    }

    const db = getDb();
    const secondaryDb = getSecondaryDb();
    const canFailoverToSecondary = Boolean(
      env.ENABLE_SECONDARY_FAILOVER && secondaryDb && status === 'published'
    );
    let result: PaginatedResponse<Article>;

    if (db) {
      try {
        if (this.isPrimaryInCooldown() && canFailoverToSecondary && secondaryDb) {
          result = await this.executeListQuery(secondaryDb, {
            status: 'published',
            categorySlug,
            sort,
            normalizedSearch,
            page,
            pageSize,
            now,
            useCursorCache: false,
          });
          result.servingSource = 'secondary';
        } else {
          result = await this.executeListQuery(db, {
            status,
            categorySlug,
            sort,
            normalizedSearch,
            page,
            pageSize,
            now,
            useCursorCache: true,
          });
          this.resetPrimaryCooldown();
          result.servingSource = 'primary';
        }
      } catch (primaryErr) {
        if (isEligibleFailoverError(primaryErr)) {
          this.tripPrimaryCooldown(primaryErr);
          if (canFailoverToSecondary && secondaryDb) {
            try {
              result = await this.executeListQuery(secondaryDb, {
                status: 'published',
                categorySlug,
                sort,
                normalizedSearch,
                page,
                pageSize,
                now,
                useCursorCache: false,
              });
              result.servingSource = 'secondary';
            } catch (secondaryErr) {
              const lastGood = this.lastGoodListCache.get(cacheKey);
              if (lastGood && lastGood.expiresAt > now) {
                logEvent('warn', 'api', 'Both Primary & Secondary failed; serving warm stale list.', {
                  error: sanitizeFirestoreError(secondaryErr),
                });
                return { ...lastGood.value, isStale: true, servingSource: 'cache' };
              }
              throw secondaryErr;
            }
          } else {
            const lastGood = this.lastGoodListCache.get(cacheKey);
            if (lastGood && lastGood.expiresAt > now) {
              logEvent('warn', 'api', 'Serving warm stale article list after Firestore read error', {
                error: sanitizeFirestoreError(primaryErr),
              });
              return { ...lastGood.value, isStale: true, servingSource: 'cache' };
            }
            throw primaryErr;
          }
        } else {
          throw primaryErr;
        }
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
        servingSource: 'primary',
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

    const active = newsDbCoordinator.getActiveNewsDb();
    let items: Article[];
    if (active) {
      try {
        const snap = await active.db
          .collection(ARTICLES_COL)
          .orderBy('collectedAt', 'desc')
          .limit(200)
          .get();
        newsDbCoordinator.recordSuccess(active.role);
        items = snap.docs.map((d) => d.data() as Article);
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const peer = newsDbCoordinator.getActiveNewsDb();
          if (peer && peer.role !== active.role) {
            const snap = await peer.db
              .collection(ARTICLES_COL)
              .orderBy('collectedAt', 'desc')
              .limit(200)
              .get();
            items = snap.docs.map((d) => d.data() as Article);
          } else {
            items = Array.from(memoryArticles.values());
          }
        } else {
          throw err;
        }
      }
    } else {
      items = Array.from(memoryArticles.values());
    }

    this.dedupCache = { expiresAt: now + CACHE_TTL_MS, value: items };
    return [...items];
  }

  async getBySlugWithSource(
    slug: string
  ): Promise<{ article: Article | null; servingSource: 'primary' | 'secondary' | 'cache' }> {
    const now = Date.now();
    const cached = this.slugCache.get(slug);
    if (cached && cached.expiresAt > now) {
      return { article: cached.value, servingSource: 'cache' };
    }

    const db = getDb();
    const secondaryDb = getSecondaryDb();
    const canFailover = Boolean(env.ENABLE_SECONDARY_FAILOVER && secondaryDb);

    if (db) {
      try {
        if (this.isPrimaryInCooldown() && canFailover && secondaryDb) {
          const secSnap = await secondaryDb
            .collection(ARTICLES_COL)
            .where('slug', '==', slug)
            .where('status', '==', 'published')
            .limit(1)
            .get();
          const secFound = secSnap.empty ? null : (secSnap.docs[0].data() as Article);
          return { article: secFound, servingSource: 'secondary' };
        }

        const snap = await db.collection(ARTICLES_COL).where('slug', '==', slug).limit(1).get();
        this.resetPrimaryCooldown();
        if (snap.empty) return { article: null, servingSource: 'primary' };
        const found = snap.docs[0].data() as Article;
        this.slugCache.set(slug, { expiresAt: now + CACHE_TTL_MS, value: found });
        this.lastGoodSlugCache.set(slug, { expiresAt: now + STALE_FALLBACK_TTL_MS, value: found });
        return { article: found, servingSource: 'primary' };
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          this.tripPrimaryCooldown(err);
          if (canFailover && secondaryDb) {
            try {
              const secSnap = await secondaryDb
                .collection(ARTICLES_COL)
                .where('slug', '==', slug)
                .where('status', '==', 'published')
                .limit(1)
                .get();
              const secFound = secSnap.empty ? null : (secSnap.docs[0].data() as Article);
              return { article: secFound, servingSource: 'secondary' };
            } catch {
              // Fall through to warm stale cache
            }
          }
          const lastGood = this.lastGoodSlugCache.get(slug);
          if (lastGood && lastGood.expiresAt > now) {
            return { article: lastGood.value, servingSource: 'cache' };
          }
        }
        throw err;
      }
    }
    for (const article of memoryArticles.values()) {
      if (article.slug === slug) return { article, servingSource: 'primary' };
    }
    return { article: null, servingSource: 'primary' };
  }

  async getBySlug(slug: string): Promise<Article | null> {
    const { article } = await this.getBySlugWithSource(slug);
    return article;
  }

  async getById(id: string): Promise<Article | null> {
    const mem = memoryArticles.get(id);
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      try {
        const doc = await active.db.collection(ARTICLES_COL).doc(id).get();
        newsDbCoordinator.recordSuccess(active.role);
        return doc.exists ? (doc.data() as Article) : null;
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            const doc = await fallback.db.collection(ARTICLES_COL).doc(id).get();
            return doc.exists ? (doc.data() as Article) : null;
          }
        }
        throw err;
      }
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

    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      try {
        const directDoc = await active.db.collection(ARTICLES_COL).doc(deterministicId).get();
        newsDbCoordinator.recordSuccess(active.role);
        if (directDoc.exists) {
          const data = directDoc.data() as Article;
          memoryArticles.set(data.id, data);
          return data;
        }
        return null;
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            const directDoc = await fallback.db.collection(ARTICLES_COL).doc(deterministicId).get();
            if (directDoc.exists) {
              const data = directDoc.data() as Article;
              memoryArticles.set(data.id, data);
              return data;
            }
          }
        }
        return null;
      }
    }

    for (const article of memoryArticles.values()) {
      if (article.canonicalUrl === canonicalUrl) return article;
    }
    return null;
  }

  async saveArticle(
    article: Article,
    options: { skipReplication?: boolean; targetRole?: DbRole } = {}
  ): Promise<Article> {
    const active = options.targetRole
      ? (() => {
          const db = newsDbCoordinator.getDbByRole(options.targetRole);
          return db ? { role: options.targetRole, db } : null;
        })()
      : newsDbCoordinator.getActiveNewsDb();

    let writtenRole: DbRole = 'primary';

    if (active) {
      try {
        await active.db.collection(ARTICLES_COL).doc(article.id).set(article, { merge: true });
        newsDbCoordinator.recordSuccess(active.role);
        writtenRole = active.role;
      } catch (err) {
        if (!options.targetRole && isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            await fallback.db.collection(ARTICLES_COL).doc(article.id).set(article, { merge: true });
            newsDbCoordinator.recordSuccess(fallback.role);
            writtenRole = fallback.role;
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }

    memoryArticles.set(article.id, article);
    this.invalidateArticleCaches();

    if (!options.skipReplication) {
      await replicationService.replicateArticleState(article, writtenRole);
    }
    return article;
  }

  async deleteArticle(id: string): Promise<void> {
    const primary = getDb();
    if (primary && !newsDbCoordinator.isPrimaryInCooldown()) {
      await primary.collection(ARTICLES_COL).doc(id).delete();
    }
    memoryArticles.delete(id);
    this.invalidateArticleCaches();
    await replicationService.deleteFromSecondary(id);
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
    // Never write view counts during Primary cooldown/failover or to Secondary
    if (this.isPrimaryInCooldown()) return;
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

    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      const readFromDb = async (db: FirebaseFirestore.Firestore, role: DbRole) => {
        const snap = await db.collection(SOURCES_COL).get();
        newsDbCoordinator.recordSuccess(role);
        if (snap.empty) {
          await Promise.all(
            DEFAULT_NEWS_SOURCES.map((s) => db.collection(SOURCES_COL).doc(s.id).set(s))
          );
          sourcesSyncedThisBoot = true;
          return DEFAULT_NEWS_SOURCES;
        }
        const existing = snap.docs.map((d) => d.data() as NewsSource);
        if (!sourcesSyncedThisBoot) {
          sourcesSyncedThisBoot = true;
          const existingIds = new Set(existing.map((s) => s.id));
          const missing = DEFAULT_NEWS_SOURCES.filter((s) => !existingIds.has(s.id));
          if (missing.length > 0) {
            await Promise.all(
              missing.map((s) => db.collection(SOURCES_COL).doc(s.id).set(s, { merge: true }))
            );
            return [...existing, ...missing];
          }
        }
        return existing;
      };

      try {
        const result = await readFromDb(active.db, active.role);
        this.sourcesCache = { expiresAt: now + CACHE_TTL_MS, value: result };
        return result;
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            const result = await readFromDb(fallback.db, fallback.role);
            this.sourcesCache = { expiresAt: now + CACHE_TTL_MS, value: result };
            return result;
          }
        }
        return DEFAULT_NEWS_SOURCES;
      }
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
      this.resetPrimaryCooldown();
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

  async checkSecondaryFirestoreHealth(): Promise<
    FirestoreHealthStatus & { replicationEnabled: boolean; failoverEnabled: boolean }
  > {
    const initialized = isSecondaryFirebaseReady();
    const secondary = getSecondaryDb();
    if (!initialized || !secondary) {
      return {
        initialized,
        reachable: false,
        replicationEnabled: env.ENABLE_SECONDARY_REPLICATION,
        failoverEnabled: env.ENABLE_SECONDARY_FAILOVER,
        error: initialized ? 'Secondary Firestore client unavailable' : 'Secondary Firebase not configured',
      };
    }

    const start = Date.now();
    try {
      await secondary.collection(ARTICLES_COL).limit(1).get();
      newsDbCoordinator.recordSuccess('secondary');
      return {
        initialized: true,
        reachable: true,
        replicationEnabled: env.ENABLE_SECONDARY_REPLICATION,
        failoverEnabled: env.ENABLE_SECONDARY_FAILOVER,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        initialized: true,
        reachable: false,
        replicationEnabled: env.ENABLE_SECONDARY_REPLICATION,
        failoverEnabled: env.ENABLE_SECONDARY_FAILOVER,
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
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      await active.db
        .collection(SYSTEM_STATE_COL)
        .doc('automation')
        .set(patch, { merge: true })
        .catch(() => {});
    }
  }

  async getAutomationState(): Promise<AutomationState> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      try {
        const doc = await active.db.collection(SYSTEM_STATE_COL).doc('automation').get();
        if (doc.exists) {
          return doc.data() as AutomationState;
        }
      } catch {
        // Fallback to memory state
      }
    }
    return { ...memoryAutomationState };
  }

  async acquireAutomationLock(lockName: string, ttlMs: number, ownerId: string): Promise<boolean> {
    const now = Date.now();
    const expiresAt = now + ttlMs;
    const active = newsDbCoordinator.getActiveNewsDb();

    if (active) {
      const ref = active.db.collection(SYSTEM_STATE_COL).doc(`lock_${lockName}`);
      try {
        const acquired = await active.db.runTransaction(async (tx) => {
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
        newsDbCoordinator.recordSuccess(active.role);
        return acquired;
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            const fbRef = fallback.db.collection(SYSTEM_STATE_COL).doc(`lock_${lockName}`);
            return fallback.db.runTransaction(async (tx) => {
              const snap = await tx.get(fbRef);
              if (snap.exists) {
                const data = snap.data() as { ownerId?: string; expiresAt?: number };
                if (data.expiresAt && data.expiresAt > now && data.ownerId !== ownerId) {
                  return false;
                }
              }
              tx.set(fbRef, { ownerId, expiresAt, acquiredAt: new Date(now).toISOString() });
              return true;
            });
          }
        }
        return false;
      }
    }

    const existing = memoryLocks.get(lockName);
    if (existing && existing.expiresAt > now && existing.ownerId !== ownerId) {
      return false;
    }
    memoryLocks.set(lockName, { ownerId, expiresAt });
    return true;
  }

  async releaseAutomationLock(lockName: string, ownerId: string): Promise<void> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      const ref = active.db.collection(SYSTEM_STATE_COL).doc(`lock_${lockName}`);
      await active.db
        .runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          if (snap.exists && (snap.data() as { ownerId?: string }).ownerId === ownerId) {
            tx.delete(ref);
          }
        })
        .catch(() => {});
      return;
    }
    const existing = memoryLocks.get(lockName);
    if (existing && existing.ownerId === ownerId) {
      memoryLocks.delete(lockName);
    }
  }

  async saveSource(source: NewsSource): Promise<NewsSource> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      await active.db
        .collection(SOURCES_COL)
        .doc(source.id)
        .set(source, { merge: true })
        .catch((err) => {
          if (isEligibleFailoverError(err)) newsDbCoordinator.tripCooldown(active.role, err);
        });
    }
    memorySources.set(source.id, source);
    this.invalidateSourcesCache();
    return source;
  }

  async deleteSource(id: string): Promise<void> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      await active.db
        .collection(SOURCES_COL)
        .doc(id)
        .delete()
        .catch((err) => {
          if (isEligibleFailoverError(err)) newsDbCoordinator.tripCooldown(active.role, err);
        });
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
