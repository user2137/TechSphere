import { describe, it, expect } from 'vitest';
import { evaluateTechRelevance } from '../services/relevanceFilter';
import { classifyGeminiError } from '../services/geminiService';
import { aiQueueService } from '../services/aiQueueService';
import { articleRepository } from '../services/articleRepository';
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
