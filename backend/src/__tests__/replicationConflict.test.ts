import { describe, expect, it } from 'vitest';
import { Article } from '@techsphere/shared';
import {
  getArticleVersionTimestamp,
  mergePeerArticle,
  shouldApplyPeerUpdate,
} from '../services/replicationService';

function makeArticle(overrides: Partial<Article>): Article {
  return {
    id: 'mismatch-1',
    slug: 'mismatch-story',
    canonicalUrl: 'https://example.com/mismatch',
    originalUrl: 'https://example.com/mismatch',
    originalTitle: 'Recovered Secondary Article',
    originalDescription: 'Full context description',
    originalLanguage: 'en',
    aiSummary: 'Detailed editorial summary of the technology story.',
    highlights: [],
    importantFacts: [],
    keywords: ['AI'],
    entities: { companies: [], technologies: [] },
    categorySlug: 'artificial-intelligence',
    categoryName: 'Artificial Intelligence',
    sourceId: 'src-1',
    sourceName: 'Example Source',
    sourceDomain: 'example.com',
    publishedAt: '2026-12-25T10:00:00.000Z',
    collectedAt: '2026-12-25T10:05:00.000Z',
    readingTimeMinutes: 3,
    status: 'published',
    isBreaking: false,
    isFeatured: false,
    isTrending: false,
    views: 5,
    crossSourceCount: 1,
    relatedSources: [],
    aiMetadata: {
      confidenceScore: 0.9,
      credibilityTier: 'high',
      requiresHumanReview: false,
      processedAt: '2026-12-25T12:00:00.000Z',
      modelUsed: 'rss-verified-recovery',
    },
    availableLanguages: ['en'],
    translations: {},
    ...overrides,
  };
}

describe('Replication Conflict Resolution (40-Article Status Mismatch Regression)', () => {
  it('prevents stale pending_review event from overwriting newer published article', () => {
    const existingPublished = makeArticle({
      status: 'published',
      aiMetadata: {
        confidenceScore: 0.9,
        credibilityTier: 'high',
        requiresHumanReview: false,
        processedAt: '2026-12-25T12:00:00.000Z',
        modelUsed: 'rss-verified-recovery',
      },
    });
    const stalePending = makeArticle({
      status: 'pending_review',
      aiMetadata: {
        confidenceScore: 0.4,
        credibilityTier: 'review_required',
        requiresHumanReview: true,
        processedAt: '2026-12-25T10:05:00.000Z',
        modelUsed: 'pending-ai',
      },
    });

    expect(shouldApplyPeerUpdate(existingPublished, stalePending)).toBe(false);
    expect(shouldApplyPeerUpdate(stalePending, existingPublished)).toBe(true);
    expect(getArticleVersionTimestamp(existingPublished)).toBeGreaterThan(
      getArticleVersionTimestamp(stalePending)
    );
  });

  it('allows newer status transitions (published -> pending_review) to replicate', () => {
    const olderPublished = makeArticle({
      status: 'published',
      aiMetadata: {
        confidenceScore: 0.9,
        credibilityTier: 'high',
        requiresHumanReview: false,
        processedAt: '2026-12-25T10:00:00.000Z',
        modelUsed: 'gemini-2.5-flash',
      },
    });
    const newerDemotion = makeArticle({
      status: 'pending_review',
      aiMetadata: {
        confidenceScore: 0.3,
        credibilityTier: 'review_required',
        requiresHumanReview: true,
        processedAt: '2026-12-26T09:00:00.000Z',
        modelUsed: 'editorial-review',
      },
    });

    expect(shouldApplyPeerUpdate(olderPublished, newerDemotion)).toBe(true);
  });

  it('preserves existing valid imageUrl, higher views, and richer summary during peer merge', () => {
    const existing = makeArticle({
      imageUrl: 'https://cdn.example.com/valid.jpg',
      imageSource: 'opengraph:og:image',
      imageAttribution: 'Image via Example Source',
      views: 42,
      aiSummary: 'A rich and complete existing summary exceeding forty characters.',
    });
    const incoming = makeArticle({
      imageUrl: undefined,
      views: 7,
      aiSummary: 'Short.',
    });

    const merged = mergePeerArticle(existing, incoming);
    expect(merged.imageUrl).toBe('https://cdn.example.com/valid.jpg');
    expect(merged.imageSource).toBe('opengraph:og:image');
    expect(merged.views).toBe(42);
    expect(merged.aiSummary).toBe('A rich and complete existing summary exceeding forty characters.');
  });
});
