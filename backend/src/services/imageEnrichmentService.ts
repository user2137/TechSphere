import { Article } from '@techsphere/shared';
import { logEvent } from '../utils/logger';
import { articleRepository } from './articleRepository';
import { extractArticleImage, ExtractedImage } from './imageService';

export interface ImageEnrichmentOptions {
  /** When true, only scans and reports enrichable articles without writing to Firestore. */
  dryRun?: boolean;
  /** Maximum number of published articles to scan in one run (quota protection). */
  maxScan?: number;
  /** Maximum number of missing-image articles to attempt extraction on in one run. */
  maxAttempts?: number;
  /** Number of articles processed concurrently per batch. */
  batchSize?: number;
  /** Delay between batches in milliseconds to avoid hammering publishers or Firestore. */
  delayMs?: number;
  /** Optional injected extractor for deterministic local testing. */
  extractor?: (article: Article) => Promise<ExtractedImage>;
  /** Optional injected loader for deterministic local testing. */
  listPublished?: (page: number, pageSize: number) => Promise<{ items: Article[]; hasMore: boolean }>;
  /** Optional injected saver for deterministic local testing. */
  saveEnriched?: (article: Article) => Promise<Article>;
}

export interface ImageEnrichmentItemResult {
  id: string;
  sourceName: string;
  title: string;
  originalUrl: string;
  status: 'enriched' | 'would_enrich' | 'skipped_valid' | 'skipped_invalid_url' | 'failed';
  imageUrl?: string;
  imageSource?: string;
  reason?: string;
}

export interface ImageEnrichmentReport {
  dryRun: boolean;
  scanned: number;
  skippedValid: number;
  skippedInvalidUrl: number;
  attempted: number;
  enriched: number;
  wouldEnrich: number;
  failed: number;
  details: ImageEnrichmentItemResult[];
}

export function isValidArticleImageUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function enrichMissingArticleImages(
  options: ImageEnrichmentOptions = {}
): Promise<ImageEnrichmentReport> {
  const dryRun = options.dryRun !== false; // Safe default: dry-run
  const maxScan = Math.max(1, Math.min(options.maxScan ?? 100, 500));
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 40, 200));
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 4, 10));
  const delayMs = Math.max(0, options.delayMs ?? 300);

  const extractor =
    options.extractor ??
    ((article: Article) => extractArticleImage({}, article.originalUrl, article.sourceName));
  const listPublished =
    options.listPublished ??
    (async (page: number, pageSize: number) => {
      const res = await articleRepository.listArticles({
        status: 'published',
        page,
        pageSize,
        sort: 'latest',
      });
      return { items: res.items, hasMore: res.hasMore };
    });
  const saveEnriched =
    options.saveEnriched ?? ((article: Article) => articleRepository.saveArticle(article));

  const report: ImageEnrichmentReport = {
    dryRun,
    scanned: 0,
    skippedValid: 0,
    skippedInvalidUrl: 0,
    attempted: 0,
    enriched: 0,
    wouldEnrich: 0,
    failed: 0,
    details: [],
  };

  const processedIds = new Set<string>();
  const candidates: Article[] = [];
  const pageSize = Math.min(25, maxScan);
  let page = 1;
  let hasMore = true;
  let haltedForQuota = false;

  while (hasMore && report.scanned < maxScan) {
    const batch = await listPublished(page, pageSize);
    if (!batch.items.length) break;

    for (const article of batch.items) {
      if (report.scanned >= maxScan) break;
      if (processedIds.has(article.id)) continue;
      processedIds.add(article.id);
      report.scanned++;

      if (isValidArticleImageUrl(article.imageUrl)) {
        report.skippedValid++;
        continue;
      }

      if (!isValidArticleImageUrl(article.originalUrl)) {
        report.skippedInvalidUrl++;
        report.details.push({
          id: article.id,
          sourceName: article.sourceName,
          title: article.originalTitle,
          originalUrl: article.originalUrl,
          status: 'skipped_invalid_url',
          reason: 'Original article URL is missing or invalid',
        });
        continue;
      }

      if (candidates.length < maxAttempts) {
        candidates.push(article);
      }
    }

    hasMore = batch.hasMore;
    page++;
  }

  for (let i = 0; i < candidates.length; i += batchSize) {
    if (haltedForQuota) break;
    const batch = candidates.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (article) => {
        if (haltedForQuota) return;
        report.attempted++;
        try {
          const extracted = await extractor(article);
          if (!isValidArticleImageUrl(extracted.imageUrl)) {
            report.failed++;
            report.details.push({
              id: article.id,
              sourceName: article.sourceName,
              title: article.originalTitle,
              originalUrl: article.originalUrl,
              status: 'failed',
              reason: 'No valid image found on original article page',
            });
            return;
          }

          if (dryRun) {
            report.wouldEnrich++;
            report.details.push({
              id: article.id,
              sourceName: article.sourceName,
              title: article.originalTitle,
              originalUrl: article.originalUrl,
              status: 'would_enrich',
              imageUrl: extracted.imageUrl,
              imageSource: extracted.imageSource,
            });
            return;
          }

          // Preserve all existing article metadata; only populate image fields
          const updated: Article = {
            ...article,
            imageUrl: extracted.imageUrl,
            imageSource: extracted.imageSource ?? 'opengraph:og:image',
            imageAttribution: extracted.imageAttribution ?? `Image via ${article.sourceName}`,
          };
          await saveEnriched(updated);
          report.enriched++;
          report.details.push({
            id: article.id,
            sourceName: article.sourceName,
            title: article.originalTitle,
            originalUrl: article.originalUrl,
            status: 'enriched',
            imageUrl: updated.imageUrl,
            imageSource: updated.imageSource,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/RESOURCE_EXHAUSTED|quota exceeded|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(msg)) {
            haltedForQuota = true;
            logEvent('error', 'collector', 'Halting image enrichment safely due to database quota/connectivity issue', {
              articleId: article.id,
              error: msg,
            });
          }
          report.failed++;
          report.details.push({
            id: article.id,
            sourceName: article.sourceName,
            title: article.originalTitle,
            originalUrl: article.originalUrl,
            status: 'failed',
            reason: msg,
          });
        }
      })
    );

    if (!haltedForQuota && delayMs > 0 && i + batchSize < candidates.length) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  logEvent('info', 'collector', 'Image enrichment run finished', {
    dryRun: report.dryRun,
    scanned: report.scanned,
    skippedValid: report.skippedValid,
    skippedInvalidUrl: report.skippedInvalidUrl,
    attempted: report.attempted,
    enriched: report.enriched,
    wouldEnrich: report.wouldEnrich,
    failed: report.failed,
  });

  return report;
}
