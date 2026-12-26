import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchArticles, fetchArticleBySlug } from '../services/newsApi';

const mockSnapshot = {
  schemaVersion: 1,
  generatedAt: '2026-12-26T01:00:00.000Z',
  totalArticles: 2,
  articles: [
    {
      id: 's1',
      slug: 'ai-snapshot-story',
      canonicalUrl: 'https://example.com/1',
      originalUrl: 'https://example.com/1',
      originalTitle: 'AI Snapshot Story',
      originalDescription: 'Desc 1',
      originalLanguage: 'en',
      aiSummary: 'Summary 1',
      highlights: [],
      importantFacts: [],
      keywords: ['AI'],
      entities: { companies: [], technologies: [] },
      categorySlug: 'artificial-intelligence',
      categoryName: 'Artificial Intelligence',
      sourceId: 'techcrunch',
      sourceName: 'TechCrunch',
      sourceDomain: 'techcrunch.com',
      publishedAt: '2026-12-26T01:00:00.000Z',
      collectedAt: '2026-12-26T01:00:00.000Z',
      readingTimeMinutes: 3,
      status: 'published',
      isBreaking: false,
      isFeatured: true,
      isTrending: false,
      views: 10,
      crossSourceCount: 1,
      aiMetadata: {
        confidenceScore: 0.9,
        credibilityTier: 'high',
        requiresHumanReview: false,
        processedAt: '2026-12-26T01:00:00.000Z',
        modelUsed: 'gemini-2.5-flash',
      },
      availableLanguages: ['en'],
      translations: {},
    },
    {
      id: 's2',
      slug: 'cyber-snapshot-story',
      canonicalUrl: 'https://example.com/2',
      originalUrl: 'https://example.com/2',
      originalTitle: 'Cyber Snapshot Story',
      originalDescription: 'Desc 2',
      originalLanguage: 'en',
      aiSummary: 'Summary 2',
      highlights: [],
      importantFacts: [],
      keywords: ['Security'],
      entities: { companies: [], technologies: [] },
      categorySlug: 'cybersecurity',
      categoryName: 'Cybersecurity',
      sourceId: 'bleepingcomputer',
      sourceName: 'BleepingComputer',
      sourceDomain: 'bleepingcomputer.com',
      publishedAt: '2026-12-26T02:00:00.000Z',
      collectedAt: '2026-12-26T02:00:00.000Z',
      readingTimeMinutes: 3,
      status: 'published',
      isBreaking: false,
      isFeatured: false,
      isTrending: true,
      views: 50,
      crossSourceCount: 2,
      aiMetadata: {
        confidenceScore: 0.95,
        credibilityTier: 'high',
        requiresHumanReview: false,
        processedAt: '2026-12-26T02:00:00.000Z',
        modelUsed: 'gemini-2.5-flash',
      },
      availableLanguages: ['en'],
      translations: {},
    },
  ],
};

describe('Frontend /news-snapshot.json Fallback', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('serves /news-snapshot.json across categories and article details when live API returns 503', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/articles')) {
        return new Response(JSON.stringify({ error: 'Service unavailable' }), { status: 503 });
      }
      if (url.includes('/news-snapshot.json')) {
        return new Response(JSON.stringify(mockSnapshot), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const homeRes = await fetchArticles({ page: 1, pageSize: 15 });
    expect(homeRes.isStale).toBe(true);
    expect(homeRes.total).toBe(2);
    expect(homeRes.items[0].slug).toBe('cyber-snapshot-story');

    const aiRes = await fetchArticles({ categorySlug: 'artificial-intelligence', page: 1, pageSize: 9 });
    expect(aiRes.isStale).toBe(true);
    expect(aiRes.total).toBe(1);
    expect(aiRes.items[0].slug).toBe('ai-snapshot-story');

    const detail = await fetchArticleBySlug('cyber-snapshot-story');
    expect(detail?.originalTitle).toBe('Cyber Snapshot Story');
  });
});
