import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SNAPSHOT_PATH = path.resolve(
  __dirname,
  '../frontend/public/news-snapshot.json'
);

const MAX_SNAPSHOT_ARTICLES = 100;

export function sanitizePublicArticle(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.status !== 'published') return null;
  if (!raw.id || !raw.slug || !raw.originalTitle || !raw.originalUrl || !raw.categorySlug || !raw.sourceName || !raw.publishedAt) {
    return null;
  }

  return {
    id: String(raw.id),
    slug: String(raw.slug),
    canonicalUrl: String(raw.canonicalUrl || raw.originalUrl),
    originalUrl: String(raw.originalUrl),
    originalTitle: String(raw.originalTitle),
    originalDescription: String(raw.originalDescription || '').slice(0, 600),
    originalLanguage: String(raw.originalLanguage || 'en'),
    aiSummary: String(raw.aiSummary || raw.originalDescription || raw.originalTitle),
    highlights: Array.isArray(raw.highlights) ? raw.highlights.slice(0, 6).map(String) : [],
    importantFacts: Array.isArray(raw.importantFacts) ? raw.importantFacts.slice(0, 6).map(String) : [],
    keywords: Array.isArray(raw.keywords) ? raw.keywords.slice(0, 8).map(String) : [],
    entities: {
      companies: Array.isArray(raw.entities?.companies) ? raw.entities.companies.slice(0, 5).map(String) : [],
      technologies: Array.isArray(raw.entities?.technologies) ? raw.entities.technologies.slice(0, 5).map(String) : [],
    },
    categorySlug: String(raw.categorySlug),
    categoryName: String(raw.categoryName || raw.categorySlug),
    sourceId: String(raw.sourceId || ''),
    sourceName: String(raw.sourceName),
    sourceDomain: String(raw.sourceDomain || ''),
    ...(raw.author ? { author: String(raw.author) } : {}),
    ...(raw.imageUrl ? { imageUrl: String(raw.imageUrl) } : {}),
    ...(raw.imageSource ? { imageSource: String(raw.imageSource) } : {}),
    ...(raw.imageAttribution ? { imageAttribution: String(raw.imageAttribution) } : {}),
    publishedAt: String(raw.publishedAt),
    collectedAt: String(raw.collectedAt || raw.publishedAt),
    readingTimeMinutes: Number(raw.readingTimeMinutes) || 3,
    status: 'published',
    isBreaking: Boolean(raw.isBreaking),
    isFeatured: Boolean(raw.isFeatured),
    isTrending: Boolean(raw.isTrending),
    views: Number(raw.views) || 0,
    crossSourceCount: Number(raw.crossSourceCount) || 1,
    ...(Array.isArray(raw.relatedSources) ? { relatedSources: raw.relatedSources.map(String) } : {}),
    aiMetadata: {
      confidenceScore: Number(raw.aiMetadata?.confidenceScore ?? 0.85),
      credibilityTier: raw.aiMetadata?.credibilityTier || 'standard',
      requiresHumanReview: Boolean(raw.aiMetadata?.requiresHumanReview),
      processedAt: String(raw.aiMetadata?.processedAt || raw.publishedAt),
      modelUsed: String(raw.aiMetadata?.modelUsed || 'gemini'),
    },
    availableLanguages: ['en'],
    translations: {},
  };
}

export function validateSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (snapshot.schemaVersion !== 1) return false;
  if (!snapshot.generatedAt || Number.isNaN(Date.parse(snapshot.generatedAt))) return false;
  if (!Array.isArray(snapshot.articles) || snapshot.articles.length === 0) return false;
  for (const a of snapshot.articles) {
    if (!a.id || !a.slug || !a.originalTitle || !a.originalUrl || a.status !== 'published') {
      return false;
    }
  }
  return true;
}

export function writeSnapshotIfChanged(snapshot, targetPath = DEFAULT_SNAPSHOT_PATH) {
  if (!validateSnapshot(snapshot)) {
    throw new Error('Refusing to write invalid or empty news snapshot.');
  }

  if (fs.existsSync(targetPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
      const prevNorm = JSON.stringify(prev.articles ?? []);
      const nextNorm = JSON.stringify(snapshot.articles ?? []);
      if (prevNorm === nextNorm) {
        return { updated: false, reason: 'unchanged' };
      }
    } catch {
      // Previous file unreadable/corrupt; proceed with atomic replacement
    }
  }

  const serialized = JSON.stringify(snapshot, null, 2) + '\n';
  const tmpPath = `${targetPath}.tmp`;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(tmpPath, serialized, 'utf8');

  // Verify atomic temp file parses cleanly before swapping
  const verified = JSON.parse(fs.readFileSync(tmpPath, 'utf8'));
  if (!validateSnapshot(verified)) {
    fs.unlinkSync(tmpPath);
    throw new Error('Atomic snapshot verification failed.');
  }

  fs.renameSync(tmpPath, targetPath);
  return { updated: true, count: snapshot.articles.length };
}

export async function generateSnapshotFromApi(
  baseUrl,
  targetPath = DEFAULT_SNAPSHOT_PATH,
  fetchImpl = fetch
) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const [page1Res, page2Res, healthRes] = await Promise.all([
    fetchImpl(`${cleanBase}/api/articles?page=1&pageSize=50`),
    fetchImpl(`${cleanBase}/api/articles?page=2&pageSize=50`),
    fetchImpl(`${cleanBase}/api/health`).catch(() => null),
  ]);

  if (!page1Res.ok) {
    console.warn(`Live API unavailable (${page1Res.status}); preserving existing snapshot.`);
    return { updated: false, reason: `api_status_${page1Res.status}` };
  }

  const page1 = await page1Res.json();
  if (page1.isStale) {
    console.warn('Live API returned stale fallback; preserving existing snapshot.');
    return { updated: false, reason: 'api_returned_stale' };
  }

  const page2 = page2Res.ok ? await page2Res.json() : { items: [] };
  const health = healthRes && healthRes.ok ? await healthRes.json() : null;

  const mergedRaw = [...(page1.items ?? []), ...(page2.items ?? [])];
  const seen = new Set();
  const articles = [];
  for (const raw of mergedRaw) {
    const clean = sanitizePublicArticle(raw);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      articles.push(clean);
      if (articles.length >= MAX_SNAPSHOT_ARTICLES) break;
    }
  }

  if (articles.length === 0) {
    console.warn('No published articles returned; preserving existing snapshot.');
    return { updated: false, reason: 'empty_articles' };
  }

  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    ...(health?.automation?.lastSuccessfulIngestion
      ? { lastSuccessfulCollectionAt: String(health.automation.lastSuccessfulIngestion) }
      : {}),
    totalArticles: Number(page1.total || articles.length),
    articles,
  };

  return writeSnapshotIfChanged(snapshot, targetPath);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const baseUrl = process.env.TECHSPHERE_URL || 'https://techsphere-zeta.vercel.app';
  generateSnapshotFromApi(baseUrl)
    .then((res) => {
      console.log('Snapshot result:', JSON.stringify(res));
    })
    .catch((err) => {
      console.error('Snapshot generation failed (existing snapshot preserved):', err.message);
      process.exitCode = 0; // Never fail cron workflow when preserving previous snapshot
    });
}
