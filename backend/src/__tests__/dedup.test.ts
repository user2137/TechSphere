import { describe, it, expect } from 'vitest';
import {
  normalizeCanonicalUrl,
  slugifyTitle,
  jaccardSimilarity,
  detectDuplicateOrRelated,
} from '../services/dedupService';

describe('dedupService', () => {
  it('strips tracking parameters and trailing slashes from canonical URLs', () => {
    const raw =
      'https://techcrunch.com/2026/12/23/ai-chip/?utm_source=rss&utm_medium=feed#section';
    expect(normalizeCanonicalUrl(raw)).toBe('https://techcrunch.com/2026/12/23/ai-chip');
  });

  it('generates clean SEO slugs', () => {
    expect(slugifyTitle('OpenAI Releases New Reasoning Model (2026)!')).toBe(
      'openai-releases-new-reasoning-model-2026'
    );
  });

  it('detects exact duplicate URLs and similar titles', () => {
    const existing = [
      {
        id: '1',
        canonicalUrl: 'https://example.com/story-a',
        originalTitle: 'NVIDIA Unveils Optical Interconnect Fabric for AI Clusters',
      },
    ] as never[];

    const urlDup = detectDuplicateOrRelated(
      'https://example.com/story-a',
      'Different Title',
      existing
    );
    expect(urlDup.isExactDuplicate).toBe(true);

    const sim = jaccardSimilarity(
      'NVIDIA Unveils Optical Interconnect Fabric for AI Clusters',
      'NVIDIA Unveils New Optical Interconnect Fabric for AI Clusters'
    );
    expect(sim).toBeGreaterThan(0.7);
  });
});
