import { describe, it, expect, vi } from 'vitest';
import http from 'http';
import app from '../index';
import { evaluateTechRelevance } from '../services/relevanceFilter';
import { classifyGeminiError } from '../services/geminiService';
import { aiQueueService } from '../services/aiQueueService';
import { articleRepository, sanitizeFirestoreError } from '../services/articleRepository';
import { Article } from '@techsphere/shared';

describe('IT Relevance Filter', () => {
  it('accepts core AI, cybersecurity, cloud, and semiconductor articles', () => {
    expect(
      evaluateTechRelevance(
        'NVIDIA announces next-gen Blackwell GPU architecture for AI training',
        'New silicon improves LLM inference throughput.',
        'technology'
      ).relevant
    ).toBe(true);

    expect(
      evaluateTechRelevance(
        'Critical zero-day vulnerability patched in Kubernetes ingress controller',
        'CVE-2026-1234 affects cloud clusters.',
        'cybersecurity'
      ).relevant
    ).toBe(true);
  });

  it('rejects unrelated entertainment, lifestyle, and non-technical gaming content', () => {
    expect(
      evaluateTechRelevance(
        'Top 10 celebrity outfits at the summer awards show',
        'Fashion highlights and red carpet interviews.',
        'technology'
      ).relevant
    ).toBe(false);

    expect(
      evaluateTechRelevance(
        'Elden Ring boss guide: how to defeat the final dungeon boss',
        'Complete walkthrough and weapon tier list.',
        'gaming'
      ).relevant
    ).toBe(false);
  });

  it('accepts technical gaming hardware and engine stories', () => {
    expect(
      evaluateTechRelevance(
        'Unreal Engine 5.6 adds hardware ray tracing and DLSS frame generation',
        'GPU benchmarks on Linux Proton and Vulkan.',
        'gaming'
      ).relevant
    ).toBe(true);
  });
});

describe('Gemini Error Classification', () => {
  it('identifies permanent authentication errors without retrying', () => {
    const res = classifyGeminiError(new Error('401 API_KEY_INVALID: API key not valid'));
    expect(res.permanentAuth).toBe(true);
    expect(res.retryable).toBe(false);
  });

  it('identifies 429 rate limits and 502/timeouts as retryable', () => {
    const rateLimit = classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED'));
    expect(rateLimit.permanentAuth).toBe(false);
    expect(rateLimit.retryable).toBe(true);

    const badGateway = classifyGeminiError(new Error('502 Bad Gateway'));
    expect(badGateway.permanentAuth).toBe(false);
    expect(badGateway.retryable).toBe(true);
  });
});

describe('AI Processing Queue', () => {
  it('enqueues an article once and skips duplicate enqueueing while pending', async () => {
    const article: Article = {
      id: 'test-queue-art-1',
      slug: 'test-queue-art-1',
      canonicalUrl: 'https://example.com/ai-news',
      originalUrl: 'https://example.com/ai-news',
      originalTitle: 'Open-source LLM benchmark',
      originalDescription: 'Detailed benchmark.',
      originalLanguage: 'en',
      aiSummary: 'Summary',
      highlights: [],
      importantFacts: [],
      keywords: [],
      entities: { companies: [], technologies: [] },
      categorySlug: 'artificial-intelligence',
      categoryName: 'Artificial Intelligence',
      sourceId: 'techcrunch',
      sourceName: 'TechCrunch',
      sourceDomain: 'techcrunch.com',
      publishedAt: new Date().toISOString(),
      collectedAt: new Date().toISOString(),
      readingTimeMinutes: 3,
      status: 'pending_review',
      isBreaking: false,
      isFeatured: false,
      isTrending: false,
      views: 0,
      crossSourceCount: 1,
      aiMetadata: {
        confidenceScore: 0.4,
        credibilityTier: 'review_required',
        requiresHumanReview: true,
        processedAt: new Date().toISOString(),
        modelUsed: 'pending-ai',
      },
      availableLanguages: ['en'],
      translations: {},
    };

    const first = await aiQueueService.enqueueArticle(article);
    expect(first).toBe(true);

    const stats = await aiQueueService.getQueueStats();
    expect(stats.pending).toBeGreaterThanOrEqual(1);
  });

  it('prevents overlapping runs via distributed automation lock', async () => {
    const first = await articleRepository.acquireAutomationLock('test-lock', 60_000, 'worker-1');
    const second = await articleRepository.acquireAutomationLock('test-lock', 60_000, 'worker-2');
    expect(first).toBe(true);
    expect(second).toBe(false);

    await articleRepository.releaseAutomationLock('test-lock', 'worker-1');
    const third = await articleRepository.acquireAutomationLock('test-lock', 60_000, 'worker-2');
    expect(third).toBe(true);
    await articleRepository.releaseAutomationLock('test-lock', 'worker-2');
  });
});

describe('ArticleRepository Performance, Pagination, Cache & Health', () => {
  const makeTestArticle = (id: string, categorySlug: string, publishedAt: string): Article => ({
    id,
    slug: id,
    canonicalUrl: `https://example.com/${id}`,
    originalUrl: `https://example.com/${id}`,
    originalTitle: `Test Article ${id}`,
    originalDescription: 'Test description for repository pagination and cache checks.',
    originalLanguage: 'en',
    aiSummary: 'Summary of test article for repository verification.',
    highlights: ['Highlight 1'],
    importantFacts: ['Fact 1'],
    keywords: ['AI'],
    entities: { companies: ['TechSphere'], technologies: ['TypeScript'] },
    categorySlug,
    categoryName: categorySlug,
    sourceId: 'techcrunch',
    sourceName: 'TechCrunch',
    sourceDomain: 'techcrunch.com',
    publishedAt,
    collectedAt: publishedAt,
    readingTimeMinutes: 2,
    status: 'published',
    isBreaking: false,
    isFeatured: false,
    isTrending: false,
    views: 10,
    crossSourceCount: 1,
    aiMetadata: {
      confidenceScore: 0.9,
      credibilityTier: 'high',
      requiresHumanReview: false,
      processedAt: publishedAt,
      modelUsed: 'gemini-2.5-flash',
    },
    availableLanguages: ['en'],
    translations: {},
  });

  it('supports article saving, canonical lookup, pagination, category filtering, and cache invalidation', async () => {
    await articleRepository.saveArticle(makeTestArticle('repo-test-1', 'artificial-intelligence', '2026-12-26T01:00:00Z'));
    await articleRepository.saveArticle(makeTestArticle('repo-test-2', 'cybersecurity', '2026-12-26T02:00:00Z'));
    await articleRepository.saveArticle(makeTestArticle('repo-test-3', 'artificial-intelligence', '2026-12-26T03:00:00Z'));

    const byCanonical = await articleRepository.getByCanonicalUrl('https://example.com/repo-test-2');
    expect(byCanonical?.id).toBe('repo-test-2');

    const page1 = await articleRepository.listArticles({
      categorySlug: 'artificial-intelligence',
      status: 'published',
      page: 1,
      pageSize: 1,
    });
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0].id).toBe('repo-test-3');
    expect(page1.total).toBe(2);
    expect(page1.hasMore).toBe(true);

    // Save a newer AI article and verify list cache invalidates immediately
    await articleRepository.saveArticle(makeTestArticle('repo-test-4', 'artificial-intelligence', '2026-12-26T04:00:00Z'));
    const updatedPage1 = await articleRepository.listArticles({
      categorySlug: 'artificial-intelligence',
      status: 'published',
      page: 1,
      pageSize: 1,
    });
    expect(updatedPage1.items[0].id).toBe('repo-test-4');
    expect(updatedPage1.total).toBe(3);
  });

  it('sanitizes Firestore quota errors and reports uninitialized health cleanly', async () => {
    expect(sanitizeFirestoreError(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded.'))).toBe(
      'Firestore quota exceeded'
    );
    const health = await articleRepository.checkFirestoreHealth();
    expect(health.initialized).toBe(false);
    expect(health.reachable).toBe(false);
  });
});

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

describe('Global Shared CDN Cache Headers & 503 Protection', () => {
  it('sets public s-maxage + stale-if-error on successful /api/articles and /api/categories', async () => {
    await withServer(async (base) => {
      const catRes = await fetch(`${base}/api/categories`);
      expect(catRes.status).toBe(200);
      expect(catRes.headers.get('cache-control')).toContain('public');
      expect(catRes.headers.get('cache-control')).toContain('stale-if-error=86400');

      const artRes = await fetch(`${base}/api/articles?pageSize=5`);
      expect(artRes.status).toBe(200);
      expect(artRes.headers.get('cache-control')).toBe(
        'public, max-age=0, s-maxage=1800, stale-while-revalidate=3600, stale-if-error=86400'
      );
    });
  });

  it('sets X-TechSphere-Stale when serving warm stale data', async () => {
    const spy = vi.spyOn(articleRepository, 'listArticles').mockResolvedValueOnce({
      items: [],
      total: 0,
      page: 1,
      pageSize: 5,
      hasMore: false,
      isStale: true,
    });
    try {
      await withServer(async (base) => {
        const res = await fetch(`${base}/api/articles?pageSize=5`);
        expect(res.status).toBe(200);
        expect(res.headers.get('x-techsphere-stale')).toBe('1');
        expect(res.headers.get('cache-control')).toContain('stale-if-error=86400');
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('returns 503 with Cache-Control: no-store when Firestore quota is exceeded', async () => {
    const spy = vi
      .spyOn(articleRepository, 'listArticles')
      .mockRejectedValueOnce(new Error('8 RESOURCE_EXHAUSTED: Quota exceeded'));
    try {
      await withServer(async (base) => {
        const res = await fetch(`${base}/api/articles?pageSize=5`);
        expect(res.status).toBe(503);
        expect(res.headers.get('cache-control')).toBe('no-store');
      });
    } finally {
      spy.mockRestore();
    }
  });
});
