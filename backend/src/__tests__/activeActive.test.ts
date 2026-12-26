import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Article } from '@techsphere/shared';
import * as firebaseCfg from '../config/firebase';
import { env } from '../config/env';
import { articleRepository } from '../services/articleRepository';
import { aiQueueService } from '../services/aiQueueService';
import { newsDbCoordinator } from '../services/newsDbCoordinator';
import { replicationService } from '../services/replicationService';
import { detectDuplicateOrRelated } from '../services/dedupService';

function makeArt(id: string, status: Article['status'] = 'published'): Article {
  const ts = '2026-12-26T05:00:00.000Z';
  return {
    id,
    slug: id,
    canonicalUrl: `https://example.com/${id}`,
    originalUrl: `https://example.com/${id}`,
    originalTitle: `Active-Active Story ${id}`,
    originalDescription: 'Full technical description for active-active testing.',
    originalLanguage: 'en',
    aiSummary: 'Detailed AI summary of the technology story.',
    highlights: ['H1'],
    importantFacts: ['F1'],
    keywords: ['AI'],
    entities: { companies: ['TechSphere'], technologies: ['Firestore'] },
    categorySlug: 'artificial-intelligence',
    categoryName: 'Artificial Intelligence',
    sourceId: 'techcrunch',
    sourceName: 'TechCrunch',
    sourceDomain: 'techcrunch.com',
    imageUrl: 'https://example.com/img.jpg',
    publishedAt: ts,
    collectedAt: ts,
    readingTimeMinutes: 3,
    status,
    isBreaking: false,
    isFeatured: false,
    isTrending: false,
    views: 0,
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

function makeMockDb(initial: Article[] = []) {
  const cols = new Map<string, Map<string, Record<string, unknown>>>([
    ['articles', new Map()],
    ['sources', new Map()],
    ['ai_processing_queue', new Map()],
    ['system_state', new Map()],
    ['users', new Map()],
  ]);
  for (const a of initial) cols.get('articles')!.set(a.id, { ...a });

  let failReads: Error | null = null;
  let failWrites: Error | null = null;

  const makeSnap = (list: Array<{ id: string; data: Record<string, unknown> }>) => ({
    empty: list.length === 0,
    docs: list.map((d) => ({ id: d.id, exists: true, data: () => d.data })),
  });

  const makeQuery = (col: string, filters: Array<[string, unknown]> = [], limitN?: number) => {
    const run = () => {
      if (failReads) throw failReads;
      const map = cols.get(col) ?? new Map();
      let list = Array.from(map.entries()).map(([id, data]) => ({ id, data }));
      for (const [k, v] of filters) list = list.filter((x) => x.data[k] === v);
      if (typeof limitN === 'number') list = list.slice(0, limitN);
      return list;
    };
    return {
      where: (k: string, _op: string, v: unknown) => makeQuery(col, [...filters, [k, v]], limitN),
      orderBy: () => makeQuery(col, filters, limitN),
      limit: (n: number) => makeQuery(col, filters, n),
      startAfter: () => makeQuery(col, filters, limitN),
      select: () => makeQuery(col, filters, limitN),
      get: async () => makeSnap(run()),
      count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
    };
  };

  return {
    collection: (col: string) => {
      if (!cols.has(col)) cols.set(col, new Map());
      return {
        ...makeQuery(col),
        doc: (id: string) => ({
          id,
          get: async () => {
            if (failReads) throw failReads;
            const d = cols.get(col)!.get(id);
            return { id, exists: Boolean(d), data: () => d };
          },
          set: async (data: Record<string, unknown>) => {
            if (failWrites) throw failWrites;
            cols.get(col)!.set(id, { ...(cols.get(col)!.get(id) ?? {}), ...data });
          },
          delete: async () => {
            if (failWrites) throw failWrites;
            cols.get(col)!.delete(id);
          },
        }),
      };
    },
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      if (failReads || failWrites) throw failReads || failWrites;
      return fn({
        get: async (ref: { get: () => Promise<unknown> }) => ref.get(),
        set: (ref: { set: (d: Record<string, unknown>) => Promise<void> }, d: Record<string, unknown>) =>
          ref.set(d),
        delete: (ref: { delete: () => Promise<void> }) => ref.delete(),
      });
    },
    _failReads: (e: Error | null) => {
      failReads = e;
    },
    _failWrites: (e: Error | null) => {
      failWrites = e;
    },
    _map: (col: string) => cols.get(col)!,
  };
}

describe('Dual-Firebase Active-Active Scenarios (A–H)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    articleRepository.invalidateArticleCaches();
    newsDbCoordinator.resetForTests();
    replicationService.resetForTests();
    env.ENABLE_SECONDARY_REPLICATION = true;
    env.ENABLE_SECONDARY_FAILOVER = true;
  });

  it('Scenarios A–H: normal, failover, Secondary RSS/AI writes, bidirectional sync, hysteresis recovery, dedup & user isolation', async () => {
    const primary = makeMockDb([makeArt('old-1', 'published')]);
    const secondary = makeMockDb([makeArt('old-1', 'published')]);
    vi.spyOn(firebaseCfg, 'getDb').mockReturnValue(primary as never);
    vi.spyOn(firebaseCfg, 'getSecondaryDb').mockReturnValue(secondary as never);

    // Scenario A: Both healthy -> normal mode, Primary serves & replicates to Secondary
    expect(newsDbCoordinator.getOperatingMode()).toBe('normal');
    await articleRepository.saveArticle(makeArt('new-from-pri', 'published'));
    expect(secondary._map('articles').has('new-from-pri')).toBe(true);

    // Scenario B & D: Primary quota exhausted -> automatic rotation to Secondary for reads, locks, AI queue & writes
    primary._failReads(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded'));
    primary._failWrites(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded'));
    articleRepository.invalidateArticleCaches();

    const failoverRead = await articleRepository.listArticles({ page: 1, pageSize: 10 });
    expect(failoverRead.servingSource).toBe('secondary');
    expect(newsDbCoordinator.getOperatingMode()).toBe('secondary_failover');

    // RSS ingestion lock + AI queue + new article write all work on Secondary while Primary is exhausted
    const lockOk = await articleRepository.acquireAutomationLock('collect', 60_000, 'worker-sec');
    expect(lockOk).toBe(true);
    await articleRepository.releaseAutomationLock('collect', 'worker-sec');

    const secArticle = makeArt('new-from-sec', 'published');
    await articleRepository.saveArticle(secArticle);
    await aiQueueService.enqueueArticle(secArticle);
    expect(secondary._map('articles').has('new-from-sec')).toBe(true);
    expect(secondary._map('ai_processing_queue').has('new-from-sec')).toBe(true);
    expect(primary._map('articles').has('new-from-sec')).toBe(false);

    // User data stays strictly in Primary (never replicated to Secondary)
    expect(secondary._map('users').size).toBe(0);

    // Scenario H: Duplicate RSS prevention preserves existing article
    const dedup = detectDuplicateOrRelated('https://example.com/new-from-sec?utm_source=x', 'Active-Active Story new-from-sec', [secArticle]);
    expect(dedup.isExactDuplicate).toBe(true);

    // Scenario E: Both unavailable -> degraded mode
    secondary._failReads(new Error('14 UNAVAILABLE'));
    newsDbCoordinator.tripCooldown('secondary', new Error('14 UNAVAILABLE'));
    expect(newsDbCoordinator.getOperatingMode()).toBe('degraded');

    // Scenario F & G: Primary & Secondary recover -> hysteresis (primary_recovery -> 2 probes -> normal) + bidirectional sync
    primary._failReads(null);
    primary._failWrites(null);
    secondary._failReads(null);
    const future = Date.now() + 6 * 60 * 1000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(future);
    try {
      expect(newsDbCoordinator.isPrimaryInCooldown()).toBe(false);
      expect(newsDbCoordinator.isSecondaryInCooldown()).toBe(false);
      expect(newsDbCoordinator.getOperatingMode()).toBe('primary_recovery');

      // Reconcile syncs Secondary's 'new-from-sec' back to Primary!
      const rec = await replicationService.reconcilePendingReplication(25);
      expect(rec.toPrimaryUpsertsSucceeded).toBe(1);
      expect(primary._map('articles').has('new-from-sec')).toBe(true);
      expect(primary._map('articles').has('old-1')).toBe(true);

      // Second healthy probe completes hysteresis recovery -> normal mode
      newsDbCoordinator.recordSuccess('primary');
      expect(newsDbCoordinator.getOperatingMode()).toBe('normal');
    } finally {
      nowSpy.mockRestore();
    }
  });
});
