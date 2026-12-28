import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { dailyPublishCap, todayUtcDate } from '../services/dailyPublishCapService';

const mockGetActiveNewsDb = vi.hoisted(() => vi.fn());
const mockTripCooldown = vi.hoisted(() => vi.fn());
const mockReplicateArticleState = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockGetSecondaryDb = vi.hoisted(() => vi.fn(() => null));
const mockIsSecondaryFirebaseReady = vi.hoisted(() => vi.fn(() => false));

vi.mock('../services/newsDbCoordinator', async (importActual) => {
  const actual = await importActual<typeof import('../services/newsDbCoordinator')>();
  return {
    ...actual,
    newsDbCoordinator: {
      ...actual.newsDbCoordinator,
      getActiveNewsDb: mockGetActiveNewsDb,
      tripCooldown: mockTripCooldown,
    },
  };
});

vi.mock('../services/replicationService', () => ({
  replicationService: {
    replicateArticleState: mockReplicateArticleState,
  },
}));

vi.mock('../config/firebase', () => ({
  getSecondaryDb: mockGetSecondaryDb,
  isSecondaryFirebaseReady: mockIsSecondaryFirebaseReady,
}));

function makeMockRef(path: string) {
  return {
    path,
    collection: vi.fn((subPath: string) => makeMockRef(`${path}/${subPath}`)),
    doc: vi.fn((id: string) => makeMockRef(`${path}/${id}`)),
  };
}

function createMockDb(options: {
  counterExists?: boolean;
  counterCount?: number;
  articleExists?: boolean;
  articleStatus?: string;
  transactionError?: Error;
  failoverOnFirstAttempt?: boolean;
}) {
  let counterDoc: Record<string, unknown> | null =
    options.counterExists !== false
      ? { date: '2026-12-28', count: options.counterCount ?? 0, publishedIds: [], reservations: {} }
      : null;
  let articleDoc: Record<string, unknown> | null =
    options.articleExists !== false
      ? { id: 'test-article', status: options.articleStatus ?? 'pending_review', title: 'Test Article' }
      : null;

  const callCount = { value: 0 };

  interface MockTx {
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
  }

  const tx: MockTx = {
    get: vi.fn((ref: { path?: string }) => {
      if (ref.path && ref.path.includes('dailyPublish')) {
        return { exists: counterDoc !== null, data: () => counterDoc };
      }
      if (ref.path && ref.path.includes('articles')) {
        return { exists: articleDoc !== null, data: () => articleDoc };
      }
      return { exists: false, data: () => null };
    }),
    set: vi.fn((ref: { path?: string }, data: Record<string, unknown>) => {
      if (ref.path && ref.path.includes('dailyPublish')) {
        counterDoc = data;
      }
      if (ref.path && ref.path.includes('articles')) {
        articleDoc = { ...articleDoc, ...data };
      }
    }),
  };

  const runTransaction = vi.fn(async (callback: (tx: MockTx) => unknown) => {
    callCount.value++;
    if (options.transactionError) {
      throw options.transactionError;
    }
    if (options.failoverOnFirstAttempt && callCount.value === 1) {
      const err: Error & { code?: number } = new Error('Service unavailable');
      err.code = 503;
      throw err;
    }
    return await callback(tx);
  });

  const db = {
    runTransaction,
    collection: vi.fn((path: string) => makeMockRef(path)),
    doc: vi.fn((id: string) => makeMockRef(id)),
  };

  return { db, tx, runTransaction, callCount, getCounter: () => counterDoc };
}

describe('daily publish cap service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetActiveNewsDb.mockReturnValue(null);
    mockTripCooldown.mockReset();
    mockReplicateArticleState.mockReset();
    mockGetSecondaryDb.mockReturnValue(null);
    mockIsSecondaryFirebaseReady.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns a UTC date in YYYY-MM-DD format', () => {
    expect(todayUtcDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('fails closed (blocks) when no Firestore is configured', async () => {
    const result = await dailyPublishCap.tryReserveAndPublish('test-article-id', {
      status: 'published',
    });
    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
  });

  it('reports metrics without throwing when Firestore is absent', async () => {
    const metrics = await dailyPublishCap.getMetricsSafe();
    expect(metrics).not.toBeNull();
    expect(metrics!.cap).toBe(125);
    expect(metrics!.date).toBe(todayUtcDate());
    expect(typeof metrics!.remaining).toBe('number');
  });

  it('never throws from getMetricsSafe (returns object)', async () => {
    const metrics = await dailyPublishCap.getMetricsSafe();
    expect(metrics).toHaveProperty('date');
    expect(metrics).toHaveProperty('cap');
    expect(metrics).toHaveProperty('remaining');
  });

  // --- New regression tests with mocked Firestore ---

  it('creates counter document on first reservation when counter does not exist', async () => {
    const { db, tx, getCounter } = createMockDb({ counterExists: false, articleExists: true });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('test-article', { status: 'published' });

    expect(result.outcome).toBe('granted');
    if (result.outcome === 'granted') {
      expect(result.countAfter).toBe(1);
      expect(result.alreadyCounted).toBe(false);
    }
    expect(tx.set).toHaveBeenCalled();
    expect(getCounter()!.count).toBe(1);
    expect(getCounter()!.publishedIds).toContain('test-article');
  });

  it('successfully reserves a slot when counter exists with count below cap', async () => {
    const { db, getCounter } = createMockDb({ counterExists: true, counterCount: 5, articleExists: true });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('new-article', { status: 'published' });

    expect(result.outcome).toBe('granted');
    if (result.outcome === 'granted') {
      expect(result.countAfter).toBe(6);
      expect(result.alreadyCounted).toBe(false);
    }
    expect(getCounter()!.count).toBe(6);
    expect(getCounter()!.publishedIds).toContain('new-article');
  });

  it('is idempotent: same articleId returns alreadyCounted without incrementing on second call', async () => {
    const { db, getCounter } = createMockDb({
      counterExists: true,
      counterCount: 3,
      articleExists: true,
    });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    // First call: article not yet in publishedIds, so it increments
    const result1 = await dailyPublishCap.tryReserveAndPublish('existing-article', { status: 'published' });
    expect(result1.outcome).toBe('granted');
    if (result1.outcome === 'granted') {
      expect(result1.alreadyCounted).toBe(false);
      expect(result1.countAfter).toBe(4);
    }

    // Second call: same articleId, should be alreadyCounted
    const result2 = await dailyPublishCap.tryReserveAndPublish('existing-article', { status: 'published' });
    expect(result2.outcome).toBe('granted');
    if (result2.outcome === 'granted') {
      expect(result2.alreadyCounted).toBe(true);
      expect(result2.countAfter).toBe(4);
    }

    expect(getCounter()!.count).toBe(4);
    expect(getCounter()!.publishedIds).toContain('existing-article');
  });

  it('blocks when cap is reached', async () => {
    const { db, getCounter } = createMockDb({
      counterExists: true,
      counterCount: 125,
      articleExists: true,
    });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('overflow-article', { status: 'published' });

    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('cap_reached');
      expect(result.count).toBe(125);
      expect(result.cap).toBe(125);
    }
    expect(getCounter()!.count).toBe(125);
    expect(getCounter()!.publishedIds).not.toContain('overflow-article');
  });

  it('blocks when counter is unavailable (no Firestore)', async () => {
    mockGetActiveNewsDb.mockReturnValue(null);

    const result = await dailyPublishCap.tryReserveAndPublish('test-article', { status: 'published' });

    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
  });

  it('blocks when article document is missing (ARTICLE_MISSING)', async () => {
    const { db } = createMockDb({ counterExists: false, articleExists: false });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('missing-article', { status: 'published' });

    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
  });

  it('retries on failover error and succeeds on second attempt', async () => {
    const { db, runTransaction, getCounter } = createMockDb({
      counterExists: false,
      articleExists: true,
      failoverOnFirstAttempt: true,
    });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('retry-article', { status: 'published' });

    expect(result.outcome).toBe('granted');
    expect(runTransaction).toHaveBeenCalledTimes(2); // First attempt failed, second succeeded
    expect(getCounter()!.count).toBe(1);
    expect(mockTripCooldown).toHaveBeenCalled();
  });

  it('blocks after exhausting retries on persistent failover error', async () => {
    const { db, runTransaction } = createMockDb({
      counterExists: false,
      articleExists: true,
      failoverOnFirstAttempt: true,
      transactionError: Object.assign(new Error('Persistent failure'), { code: 503 }),
    });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('fail-article', { status: 'published' });

    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
    expect(runTransaction).toHaveBeenCalledTimes(3); // Initial + 2 retries
  });

  it('does not retry on non-failover transaction error', async () => {
    const { db, runTransaction } = createMockDb({
      counterExists: false,
      articleExists: true,
      transactionError: new Error('Permission denied'),
    });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('perm-article', { status: 'published' });

    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
    expect(runTransaction).toHaveBeenCalledTimes(1); // No retry for non-failover error
    expect(mockTripCooldown).not.toHaveBeenCalled();
  });

  it('reserves multiple unique slots sequentially', async () => {
    const { db, getCounter } = createMockDb({ counterExists: false, articleExists: true });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const articles = ['article-1', 'article-2', 'article-3'];
    const results = [];
    for (const id of articles) {
      const r = await dailyPublishCap.tryReserveAndPublish(id, { status: 'published' });
      results.push(r);
    }

    expect(results.every((r) => r.outcome === 'granted')).toBe(true);
    expect(getCounter()!.count).toBe(3);
    articles.forEach((id) => {
      expect(getCounter()!.publishedIds).toContain(id);
    });
  });

  it('preserves fail-closed behavior: never publishes if counter transaction fails', async () => {
    const { db, runTransaction } = createMockDb({
      counterExists: false,
      articleExists: true,
      transactionError: new Error('Deadline exceeded'),
    });
    mockGetActiveNewsDb.mockReturnValue({ role: 'primary', db });

    const result = await dailyPublishCap.tryReserveAndPublish('fail-closed-article', { status: 'published' });

    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
    expect(runTransaction).toHaveBeenCalledTimes(1); // No retry for non-failover error
  });
});
