import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
// @ts-expect-error JS script module without .d.ts declarations
import { generateSnapshotFromApi, validateSnapshot, writeSnapshotIfChanged } from '../../../scripts/generate-snapshot.mjs';

describe('Durable Global News Snapshot Generator', () => {
  const sampleArticle = {
    id: 'snap-art-1',
    slug: 'snap-art-1',
    canonicalUrl: 'https://example.com/snap-1',
    originalUrl: 'https://example.com/snap-1',
    originalTitle: 'AI Chip Breakthrough',
    originalDescription: 'New architecture improves efficiency.',
    originalLanguage: 'en',
    aiSummary: 'Summary of AI chip breakthrough.',
    highlights: ['H1'],
    importantFacts: ['F1'],
    keywords: ['AI'],
    entities: { companies: ['Acme'], technologies: ['NPU'] },
    categorySlug: 'artificial-intelligence',
    categoryName: 'Artificial Intelligence',
    sourceId: 'techcrunch',
    sourceName: 'TechCrunch',
    sourceDomain: 'techcrunch.com',
    publishedAt: '2026-12-26T00:00:00.000Z',
    collectedAt: '2026-12-26T00:00:00.000Z',
    readingTimeMinutes: 3,
    status: 'published',
    isBreaking: false,
    isFeatured: true,
    isTrending: false,
    views: 5,
    crossSourceCount: 1,
    aiMetadata: {
      confidenceScore: 0.92,
      credibilityTier: 'high',
      requiresHumanReview: false,
      processedAt: '2026-12-26T00:00:00.000Z',
      modelUsed: 'gemini-2.5-flash',
    },
  };

  it('writes valid snapshot atomically, skips unchanged rewrites, and preserves previous snapshot on invalid input', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'techsphere-snap-'));
    const snapPath = path.join(tmpDir, 'news-snapshot.json');

    const validSnap = {
      schemaVersion: 1,
      generatedAt: '2026-12-26T01:00:00.000Z',
      totalArticles: 1,
      articles: [sampleArticle],
    };

    const first = writeSnapshotIfChanged(validSnap, snapPath);
    expect(first).toEqual({ updated: true, count: 1 });
    expect(validateSnapshot(JSON.parse(fs.readFileSync(snapPath, 'utf8')))).toBe(true);

    // Same articles with newer timestamp must not rewrite
    const unchanged = writeSnapshotIfChanged(
      { ...validSnap, generatedAt: '2026-12-26T02:00:00.000Z' },
      snapPath
    );
    expect(unchanged).toEqual({ updated: false, reason: 'unchanged' });

    // Empty/invalid snapshot throws and leaves previous snapshot intact
    expect(() =>
      writeSnapshotIfChanged(
        { schemaVersion: 1, generatedAt: '2026-12-26T03:00:00.000Z', totalArticles: 0, articles: [] },
        snapPath
      )
    ).toThrow();
    const preserved = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    expect(preserved.articles).toHaveLength(1);
    expect(preserved.articles[0].id).toBe('snap-art-1');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('preserves existing snapshot when live API returns 503 (Firestore quota exceeded)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'techsphere-snap-503-'));
    const snapPath = path.join(tmpDir, 'news-snapshot.json');
    writeSnapshotIfChanged(
      {
        schemaVersion: 1,
        generatedAt: '2026-12-26T01:00:00.000Z',
        totalArticles: 1,
        articles: [sampleArticle],
      },
      snapPath
    );

    const mockFetch = async () =>
      new Response(JSON.stringify({ error: 'Firestore quota exceeded' }), { status: 503 });

    const res = await generateSnapshotFromApi('https://techsphere-zeta.vercel.app', snapPath, mockFetch);
    expect(res).toEqual({ updated: false, reason: 'api_status_503' });
    const after = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    expect(after.articles).toHaveLength(1);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
