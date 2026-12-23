import { Article } from '@techsphere/shared';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
]);

export function normalizeCanonicalUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    let normalized = parsed.toString();
    if (normalized.endsWith('/') && parsed.pathname !== '/') {
      normalized = normalized.slice(0, -1);
    }
    return normalized;
  } catch {
    return rawUrl.trim();
  }
}

export function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 72);
  return base || `story-${Date.now()}`;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

export function jaccardSimilarity(a: string, b: string): number {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DedupResult {
  isExactDuplicate: boolean;
  isSimilarStory: boolean;
  matchedArticle?: Article;
  similarityScore: number;
}

export function detectDuplicateOrRelated(
  canonicalUrl: string,
  title: string,
  existingArticles: Article[]
): DedupResult {
  for (const existing of existingArticles) {
    if (existing.canonicalUrl === canonicalUrl) {
      return {
        isExactDuplicate: true,
        isSimilarStory: true,
        matchedArticle: existing,
        similarityScore: 1,
      };
    }

    const sim = jaccardSimilarity(title, existing.originalTitle);
    if (sim >= 0.72) {
      return {
        isExactDuplicate: true,
        isSimilarStory: true,
        matchedArticle: existing,
        similarityScore: sim,
      };
    }

    if (sim >= 0.45) {
      return {
        isExactDuplicate: false,
        isSimilarStory: true,
        matchedArticle: existing,
        similarityScore: sim,
      };
    }
  }

  return {
    isExactDuplicate: false,
    isSimilarStory: false,
    similarityScore: 0,
  };
}
