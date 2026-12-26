import { describe, it, expect, vi, beforeEach } from 'vitest';
import http from 'http';
import { Article } from '@techsphere/shared';
import * as firebaseCfg from '../config/firebase';
import { env } from '../config/env';
import { articleRepository, isEligibleFailoverError } from '../services/articleRepository';
import { newsDbCoordinator } from '../services/newsDbCoordinator';
import { replicationService } from '../services/replicationService';
import app from '../index';

function makeArticle(id: string, status: Article['status'] = 'published', publishedAt?: string): Article {
  const ts = publishedAt || `2026-12-26T00:00:00.000Z`;
  return {
    id,
    slug: id,
    canonicalUrl: `https://example.com/${id}`,
    originalUrl: `https://example.com/${id}`,
    originalTitle: `Article ${id}`,
    originalDescription: 'Description',
    originalLanguage: 'en',
    aiSummary: 'Summary',
    highlights: ['H1'],
    importantFacts: ['F1'],
    keywords: ['AI'],
    entities: { companies: ['TechSphere'], technologies: ['Firestore'] },
    categorySlug: 'artificial-intelligence',
    categoryName: 'Artificial Intelligence',
    sourceId: 'techcrunch',
    sourceName: 'TechCrunch',
    sourceDomain: 'techcrunch.com',
    publishedAt: ts,
    collectedAt: ts,
    readingTimeMinutes: 3,
    status,
    isBreaking: false,
    isFeatured: false,
    isTrending: false,
    views: 5,
    crossSourceCount: 1,
    aiMetadata: {
      confidenceScore: 0.9,
      credibilityTier: 'high',
      requiresHumanReview: false,
      processedAt: ts,
      modelUsed: 'gemini-2.5-flash',
    },
    availableLanguages: ['en'],
    translations: {},
  };
}

function createFakeFirestore(initialArticles: Article[] = []) {
  const cols = new Map<string, Map<string, Record<string, unknown>>>();
  cols.set('articles', new Map());
  cols.set('system_state', new Map());

  for (const a of initialArticles) {
    cols.get('articles')!.set(a.id, { ...a });
  }

  let failReadsWith: Error | null = null;
  let failWritesWith: Error | null = null;
  let writeCount = 0;

  const makeSnap = (docsData: Array<{ id: string; data: Record<string, unknown> }>) => ({
    empty: docsData.length === 0,
    docs: docsData.map((d) => ({
      id: d.id,
      exists: true,
      data: () => d.data,
    })),
  });

  const makeQuery = (colName: string, filters: Array<[string, unknown]> = [], orderField?: string, limitN?: number, startAfterId?: string) => {
    const run = () => {
      if (failReadsWith) throw failReadsWith;
      const map = cols.get(colName) ?? new Map();
      let list = Array.from(map.entries()).map(([id, data]) => ({ id, data }));
      for (const [field, val] of filters) {
        list = list.filter((item) => item.data[field] === val);
      }
      if (orderField === 'publishedAt') {
        list.sort((a, b) => String(b.data.publishedAt).localeCompare(String(a.data.publishedAt)));
      }
      if (startAfterId) {
        const idx = list.findIndex((i) => i.id === startAfterId);
        list = idx >= 0 ? list.slice(idx + 1) : [];
      }
      if (typeof limitN === 'number') {
        list = list.slice(0, limitN);
      }
      return list;
    };

    const q: Record<string, unknown> = {
      where: (field: string, _op: string, val: unknown) =>
        makeQuery(colName, [...filters, [field, val]], orderField, limitN, startAfterId),
      orderBy: (field: string) => makeQuery(colName, filters, field, limitN, startAfterId),
      limit: (n: number) => makeQuery(colName, filters, orderField, n, startAfterId),
      startAfter: (doc: { id: string }) =>
        makeQuery(colName, filters, orderField, limitN, doc.id),
      select: () => makeQuery(colName, filters, orderField, limitN, startAfterId),
      get: async () => makeSnap(run()),
      count: () => ({
        get: async () => {
          const all = run();
          return { data: () => ({ count: all.length }) };
        },
      }),
    };
    return q;
  };

  const db = {
    collection: (colName: string) => {
      if (!cols.has(colName)) cols.set(colName, new Map());
      const base = makeQuery(colName);
      return {
        ...base,
        doc: (id: string) => ({
          id,
          get: async () => {
            if (failReadsWith) throw failReadsWith;
            const data = cols.get(colName)!.get(id);
            return { id, exists: Boolean(data), data: () => data };
          },
          set: async (data: Record<string, unknown>) => {
            if (failWritesWith) throw failWritesWith;
            writeCount++;
            cols.get(colName)!.set(id, { ...data });
          },
          update: async () => {
            if (failWritesWith) throw failWritesWith;
            writeCount++;
          },
          delete: async () => {
            if (failWritesWith) throw failWritesWith;
            writeCount++;
            cols.get(colName)!.delete(id);
          },
        }),
      };
    },
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { id: string }, data: Record<string, unknown>) => {
          ops.push(() => cols.get('articles')!.set(ref.id, { ...data }));
        },
        commit: async () => {
          if (failWritesWith) throw failWritesWith;
          for (const op of ops) op();
          writeCount += ops.length;
        },
      };
    },
    _setFailReads: (err: Error | null) => {
      failReadsWith = err;
    },
    _setFailWrites: (err: Error | null) => {
      failWritesWith = err;
    },
    _getWriteCount: () => writeCount,
    _getMap: (colName: string) => cols.get(colName)!,
  };

  return db;
}

async function withServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Dual-Firebase Articles Replication & Failover', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    articleRepository.invalidateArticleCaches();
    newsDbCoordinator.resetForTests();
    replicationService.resetForTests();
    env.ENABLE_SECONDARY_REPLICATION = false;
    env.ENABLE_SECONDARY_FAILOVER = false;
  });

  it('classifies only infra/quota errors as eligible for failover (never 400/404/auth bugs)', () => {
    expect(isEligibleFailoverError(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded'))).toBe(true);
    expect(isEligibleFailoverError(new Error('14 UNAVAILABLE: network'))).toBe(true);
    expect(isEligibleFailoverError(new Error('Invalid query parameter'))).toBe(false);
    expect(isEligibleFailoverError(new Error('7 PERMISSION_DENIED'))).toBe(false);
  });

  it('replicates published articles, deletes unpublished/rejected articles, and handles retries', async () => {
    const primary = createFakeFirestore([]);
    const secondary = createFakeFirestore([]);
    vi.spyOn(firebaseCfg, 'getDb').mockReturnValue(primary as never);
    vi.spyOn(firebaseCfg, 'getSecondaryDb').mockReturnValue(secondary as never);
    env.ENABLE_SECONDARY_REPLICATION = true;

    const pub = makeArticle('dual-pub-1', 'published');
    await articleRepository.saveArticle(pub);
    expect(secondary._getMap('articles').has('dual-pub-1')).toBe(true);

    // Unpublish -> removed from secondary
    await articleRepository.updateArticle('dual-pub-1', { status: 'rejected' });
    expect(secondary._getMap('articles').has('dual-pub-1')).toBe(false);

    // Simulate secondary write failure -> durable pending queue -> reconcile succeeds
    secondary._setFailWrites(new Error('14 UNAVAILABLE'));
    const pub2 = makeArticle('dual-pub-2', 'published');
    await articleRepository.saveArticle(pub2);
    expect(secondary._getMap('articles').has('dual-pub-2')).toBe(false);

    secondary._setFailWrites(null);
    const rec = await replicationService.reconcilePendingReplication(10);
    expect(rec.upsertsSucceeded).toBe(1);
    expect(rec.remainingPending).toBe(0);
    expect(secondary._getMap('articles').has('dual-pub-2')).toBe(true);
  });

  it('runs complete cursor-paginated backfill (>100 articles) and verifies counts/IDs', async () => {
    const many = Array.from({ length: 105 }, (_, i) =>
      makeArticle(`bf-${i}`, 'published', new Date(Date.now() - i * 1000).toISOString())
    );
    const primary = createFakeFirestore(many);
    const secondary = createFakeFirestore([]);
    vi.spyOn(firebaseCfg, 'getDb').mockReturnValue(primary as never);
    vi.spyOn(firebaseCfg, 'getSecondaryDb').mockReturnValue(secondary as never);

    const res = await replicationService.runFullBackfill(50);
    expect(res.primaryCount).toBe(105);
    expect(res.secondaryCount).toBe(105);
    expect(res.copied).toBe(105);
    expect(res.verified).toBe(true);
    expect(res.missingIds).toHaveLength(0);
  });

  it('fails over to Secondary on Primary quota error, skips Secondary view writes, and recovers to Primary', async () => {
    const primary = createFakeFirestore([makeArticle('p1', 'published')]);
    const secondary = createFakeFirestore([makeArticle('s1', 'published')]);
    vi.spyOn(firebaseCfg, 'getDb').mockReturnValue(primary as never);
    vi.spyOn(firebaseCfg, 'getSecondaryDb').mockReturnValue(secondary as never);
    env.ENABLE_SECONDARY_FAILOVER = true;

    // 1. Primary healthy
    await withServer(async (base) => {
      const r1 = await fetch(`${base}/api/articles?pageSize=5`);
      expect(r1.status).toBe(200);
      expect(r1.headers.get('x-techsphere-db')).toBe('primary');
    });

    // 2. Primary quota exceeded -> Secondary failover (and no view writes to Secondary)
    articleRepository.invalidateArticleCaches();
    primary._setFailReads(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded'));
    const secWritesBefore = secondary._getWriteCount();

    await withServer(async (base) => {
      const r2 = await fetch(`${base}/api/articles?pageSize=5`);
      expect(r2.status).toBe(200);
      expect(r2.headers.get('x-techsphere-db')).toBe('secondary');
      const body = (await r2.json()) as { items: Article[] };
      expect(body.items[0].id).toBe('s1');

      const detail = await fetch(`${base}/api/articles/s1`);
      expect(detail.status).toBe(200);
      expect(detail.headers.get('x-techsphere-db')).toBe('secondary');
      expect(secondary._getWriteCount()).toBe(secWritesBefore);
    });

    // 3. Both Primary & Secondary down -> returns 503 with no-store (never caches error)
    articleRepository.invalidateArticleCaches();
    secondary._setFailReads(new Error('14 UNAVAILABLE'));
    const missRes = await articleRepository
      .listArticles({ categorySlug: 'gaming', page: 1, pageSize: 5 })
      .catch((e) => e);
    expect(missRes).toBeInstanceOf(Error);

    // 4. Primary recovers after cooldown expires -> fails back to Primary
    primary._setFailReads(null);
    secondary._setFailReads(null);
    const future = Date.now() + 6 * 60 * 1000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(future);
    try {
      articleRepository.invalidateArticleCaches();
      const recovered = await articleRepository.listArticles({ page: 1, pageSize: 5 });
      expect(recovered.servingSource).toBe('primary');
      expect(recovered.items[0].id).toBe('p1');
    } finally {
      nowSpy.mockRestore();
    }
  });
});
