import {
  Article,
  ArticleStatus,
  ArticleTranslation,
  DashboardStats,
  NewsSource,
  PaginatedResponse,
  UserProfile,
} from '@techsphere/shared';
import { FieldValue } from 'firebase-admin/firestore';
import { getDb } from '../config/firebase';
import { DEFAULT_NEWS_SOURCES } from '../config/sources';
import { getRecentLogs } from '../utils/logger';

const ARTICLES_COL = 'articles';
const SOURCES_COL = 'sources';
const USERS_COL = 'users';
const NEWSLETTER_COL = 'newsletter_subscribers';
const SYSTEM_STATE_COL = 'system_state';

export interface AutomationState {
  lastSuccessfulIngestion?: string;
  lastIngestionResult?: Record<string, unknown>;
  lastAiProcessingAt?: string;
  lastAiResult?: Record<string, unknown>;
}

const memoryAutomationState: AutomationState = {};
const memoryLocks = new Map<string, { ownerId: string; expiresAt: number }>();
let sourcesSyncedThisBoot = false;

// In-memory store used when Firebase is not yet configured or as a fast cache
const memoryArticles = new Map<string, Article>();
const memorySources = new Map<string, NewsSource>(
  DEFAULT_NEWS_SOURCES.map((s) => [s.id, { ...s }])
);
const memoryUsers = new Map<string, UserProfile>();
const memoryNewsletter = new Set<string>();

export interface ArticleListParams {
  categorySlug?: string;
  search?: string;
  sort?: 'latest' | 'trending' | 'popular';
  status?: ArticleStatus | 'all';
  page?: number;
  pageSize?: number;
}

class ArticleRepository {
  private aiCallsToday = 0;

  incrementAiCalls(count = 1): void {
    this.aiCallsToday += count;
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

    const db = getDb();
    let items: Article[] = [];

    if (db) {
      // Newest first; single-field index is automatic, filtering happens below
      const snap = await db.collection(ARTICLES_COL).orderBy('publishedAt', 'desc').limit(1200).get();
      items = snap.docs.map((doc) => doc.data() as Article);
      if (status !== 'all') {
        items = items.filter((a) => a.status === status);
      }
      if (categorySlug && categorySlug !== 'all') {
        items = items.filter((a) => a.categorySlug === categorySlug);
      }
    } else {
      items = Array.from(memoryArticles.values());
      if (status !== 'all') {
        items = items.filter((a) => a.status === status);
      }
      if (categorySlug && categorySlug !== 'all') {
        items = items.filter((a) => a.categorySlug === categorySlug);
      }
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

    if (sort === 'trending') {
      items.sort((a, b) => Number(b.isTrending) - Number(a.isTrending) || b.views - a.views);
    } else if (sort === 'popular') {
      items.sort((a, b) => b.views - a.views);
    } else {
      items.sort(
        (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    }

    const total = items.length;
    const start = (page - 1) * pageSize;
    const paged = items.slice(start, start + pageSize);

    return {
      items: paged,
      total,
      page,
      pageSize,
      hasMore: start + pageSize < total,
    };
  }

  async getAllPublishedForDedup(): Promise<Article[]> {
    const db = getDb();
    if (db) {
      const snap = await db
        .collection(ARTICLES_COL)
        .orderBy('collectedAt', 'desc')
        .limit(250)
        .get();
      return snap.docs.map((d) => d.data() as Article);
    }
    return Array.from(memoryArticles.values());
  }

  async getBySlug(slug: string): Promise<Article | null> {
    const db = getDb();
    if (db) {
      const snap = await db.collection(ARTICLES_COL).where('slug', '==', slug).limit(1).get();
      if (snap.empty) return null;
      return snap.docs[0].data() as Article;
    }
    for (const article of memoryArticles.values()) {
      if (article.slug === slug) return article;
    }
    return null;
  }

  async getById(id: string): Promise<Article | null> {
    const db = getDb();
    if (db) {
      const doc = await db.collection(ARTICLES_COL).doc(id).get();
      return doc.exists ? (doc.data() as Article) : null;
    }
    return memoryArticles.get(id) ?? null;
  }

  async getByCanonicalUrl(canonicalUrl: string): Promise<Article | null> {
    const db = getDb();
    if (db) {
      const snap = await db
        .collection(ARTICLES_COL)
        .where('canonicalUrl', '==', canonicalUrl)
        .limit(1)
        .get();
      return snap.empty ? null : (snap.docs[0].data() as Article);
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
    const db = getDb();
    if (db) {
      const snap = await db.collection(SOURCES_COL).get();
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
    }
    return Array.from(memorySources.values());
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
    return source;
  }

  async deleteSource(id: string): Promise<void> {
    const db = getDb();
    if (db) {
      await db.collection(SOURCES_COL).doc(id).delete();
    }
    memorySources.delete(id);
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
    const all = await this.listArticles({ status: 'all', pageSize: 500 });
    const sources = await this.listSources();
    const logs = getRecentLogs(200);
    const cutoff = Date.now() - 24 * 3600 * 1000;

    let translationsCached = 0;
    for (const a of all.items) {
      translationsCached += Object.keys(a.translations ?? {}).length;
    }

    const automation = await this.getAutomationState();

    return {
      totalArticles: all.total,
      publishedArticles: all.items.filter((a) => a.status === 'published').length,
      pendingArticles: all.items.filter((a) => a.status === 'pending_review').length,
      rejectedArticles: all.items.filter((a) => a.status === 'rejected').length,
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
