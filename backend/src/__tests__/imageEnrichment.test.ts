import { describe, expect, it, vi } from 'vitest';
import { Article } from '@techsphere/shared';
import {
  enrichMissingArticleImages,
  isValidArticleImageUrl,
} from '../services/imageEnrichmentService';

function makeArticle(overrides: Partial<Article>): Article {
  return {
    id: 'art-1',
    slug: 'sample-article',
    canonicalUrl: 'https://example.com/story-1',
    originalUrl: 'https://example.com/story-1',
    originalTitle: 'Sample Tech Story',
    originalDescription: 'Detailed description',
    originalLanguage: 'en',
    aiSummary: 'Summary of story',
    highlights: ['Highlight 1'],
    importantFacts: ['Fact 1'],
    keywords: ['AI'],
    entities: { companies: ['ExampleCorp'], technologies: ['AI'] },
    categorySlug: 'artificial-intelligence',
    categoryName: 'Artificial Intelligence',
    sourceId: 'src-1',
    sourceName: 'Example News',
    sourceDomain: 'example.com',
    publishedAt: '2026-12-25T10:00:00.000Z',
    collectedAt: '2026-12-25T10:05:00.000Z',
    readingTimeMinutes: 3,
    status: 'published',
    isBreaking: false,
    isFeatured: false,
    isTrending: false,
    views: 12,
    crossSourceCount: 1,
    relatedSources: [],
    aiMetadata: {
      confidenceScore: 0.9,
      credibilityTier: 'high',
      requiresHumanReview: false,
      processedAt: '2026-12-25T10:06:00.000Z',
      modelUsed: 'gemini-2.5-flash',
    },
    availableLanguages: ['en'],
    translations: {},
    ...overrides,
  };
}

describe('One-time Image Enrichment Service', () => {
  it('validates image URLs strictly', () => {
    expect(isValidArticleImageUrl('https://cdn.example.com/photo.jpg')).toBe(true);
    expect(isValidArticleImageUrl('http://cdn.example.com/photo.png')).toBe(true);
    expect(isValidArticleImageUrl('')).toBe(false);
    expect(isValidArticleImageUrl(undefined)).toBe(false);
    expect(isValidArticleImageUrl('data:image/png;base64,abc')).toBe(false);
    expect(isValidArticleImageUrl('not-a-url')).toBe(false);
  });

  it('skips valid images, deduplicates IDs, and never writes during dry-run', async () => {
    const validArticle = makeArticle({
      id: 'valid-1',
      imageUrl: 'https://cdn.example.com/existing.jpg',
    });
    const missingArticle = makeArticle({
      id: 'missing-1',
      imageUrl: undefined,
      originalUrl: 'https://example.com/missing-1',
    });
    const invalidImgArticle = makeArticle({
      id: 'invalid-1',
      imageUrl: 'not-a-valid-url',
      originalUrl: 'https://example.com/invalid-1',
    });
    const saveMock = vi.fn(async (a: Article) => a);
    const extractorMock = vi.fn(async (a: Article) => ({
      imageUrl: `https://cdn.example.com/${a.id}.jpg`,
      imageSource: 'opengraph:og:image',
      imageAttribution: `Image via ${a.sourceName}`,
    }));

    const report = await enrichMissingArticleImages({
      dryRun: true,
      delayMs: 0,
      listPublished: async () => ({
        items: [validArticle, missingArticle, missingArticle, invalidImgArticle],
        hasMore: false,
      }),
      extractor: extractorMock,
      saveEnriched: saveMock,
    });

    expect(report.dryRun).toBe(true);
    expect(report.scanned).toBe(3);
    expect(report.skippedValid).toBe(1);
    expect(report.attempted).toBe(2);
    expect(report.wouldEnrich).toBe(2);
    expect(report.enriched).toBe(0);
    expect(saveMock).not.toHaveBeenCalled();
    expect(extractorMock).toHaveBeenCalledTimes(2);
  });

  it('preserves all article metadata when applying enriched images and logs failures', async () => {
    const missingOk = makeArticle({
      id: 'enrich-ok',
      originalTitle: 'Preserve My Title',
      aiSummary: 'Preserve My Summary',
      categorySlug: 'cybersecurity',
      publishedAt: '2026-12-20T08:00:00.000Z',
      views: 99,
      imageUrl: undefined,
    });
    const missingFail = makeArticle({
      id: 'enrich-fail',
      imageUrl: undefined,
      originalUrl: 'https://blocked.example.com/article',
    });

    const saved: Article[] = [];
    const report = await enrichMissingArticleImages({
      dryRun: false,
      delayMs: 0,
      listPublished: async () => ({
        items: [missingOk, missingFail],
        hasMore: false,
      }),
      extractor: async (a) => {
        if (a.id === 'enrich-ok') {
          return {
            imageUrl: 'https://cdn.example.com/found.webp',
            imageSource: 'opengraph:og:image',
            imageAttribution: 'Image via Example News',
          };
        }
        return {};
      },
      saveEnriched: async (a) => {
        saved.push(a);
        return a;
      },
    });

    expect(report.enriched).toBe(1);
    expect(report.failed).toBe(1);
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('enrich-ok');
    expect(saved[0].originalTitle).toBe('Preserve My Title');
    expect(saved[0].aiSummary).toBe('Preserve My Summary');
    expect(saved[0].categorySlug).toBe('cybersecurity');
    expect(saved[0].publishedAt).toBe('2026-12-20T08:00:00.000Z');
    expect(saved[0].views).toBe(99);
    expect(saved[0].imageUrl).toBe('https://cdn.example.com/found.webp');
    expect(saved[0].imageSource).toBe('opengraph:og:image');
  });
});
