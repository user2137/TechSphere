import Parser from 'rss-parser';
import crypto from 'crypto';
import { Article, NewsSource } from '@techsphere/shared';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { articleRepository } from './articleRepository';
import { detectDuplicateOrRelated, normalizeCanonicalUrl, slugifyTitle } from './dedupService';
import { geminiService } from './geminiService';
import { extractArticleImage } from './imageService';

const rssParser = new Parser({
  timeout: 12000,
  customFields: {
    item: ['media:content', 'media:thumbnail'],
  },
  headers: {
    'User-Agent': 'TechSphere-NewsAggregator/1.0 (+https://techsphere.news)',
  },
});

export interface IngestionRunResult {
  sourcesChecked: number;
  itemsScanned: number;
  newArticlesPublished: number;
  newArticlesQueuedForReview: number;
  duplicatesSkipped: number;
  errors: number;
}

function stripHtml(html = ''): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchRssWithRetry(url: string, retries = 2): Promise<Parser.Output<Record<string, unknown>>> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return (await rssParser.parseURL(url)) as unknown as Parser.Output<Record<string, unknown>>;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

class CollectorService {
  private isRunning = false;

  async runIngestion(maxItemsPerSource = 5): Promise<IngestionRunResult> {
    if (this.isRunning) {
      logEvent('warn', 'collector', 'Ingestion run skipped because another run is in progress.');
      return {
        sourcesChecked: 0,
        itemsScanned: 0,
        newArticlesPublished: 0,
        newArticlesQueuedForReview: 0,
        duplicatesSkipped: 0,
        errors: 0,
      };
    }

    this.isRunning = true;
    const summary: IngestionRunResult = {
      sourcesChecked: 0,
      itemsScanned: 0,
      newArticlesPublished: 0,
      newArticlesQueuedForReview: 0,
      duplicatesSkipped: 0,
      errors: 0,
    };

    try {
      const sources = await articleRepository.listSources();
      const enabledSources = sources.filter((s) => s.enabled);
      const existingArticles = await articleRepository.getAllPublishedForDedup();

      for (const source of enabledSources) {
        summary.sourcesChecked++;
        try {
          const result = await this.collectFromSource(
            source,
            existingArticles,
            maxItemsPerSource
          );
          summary.itemsScanned += result.scanned;
          summary.newArticlesPublished += result.published;
          summary.newArticlesQueuedForReview += result.queued;
          summary.duplicatesSkipped += result.duplicates;

          await articleRepository.saveSource({
            ...source,
            lastFetchedAt: new Date().toISOString(),
            lastStatus: 'ok',
            lastError: undefined,
            articlesCollected: source.articlesCollected + result.published + result.queued,
          });
        } catch (err) {
          summary.errors++;
          const message = err instanceof Error ? err.message : String(err);
          logEvent('error', 'collector', `Failed to collect from ${source.name}`, {
            sourceId: source.id,
            error: message,
          });
          await articleRepository.saveSource({
            ...source,
            lastFetchedAt: new Date().toISOString(),
            lastStatus: 'error',
            lastError: message,
          });
        }
      }

      logEvent('info', 'collector', 'Ingestion cycle completed', { ...summary });
      return summary;
    } finally {
      this.isRunning = false;
    }
  }

  private async collectFromSource(
    source: NewsSource,
    existingArticles: Article[],
    maxItems: number
  ): Promise<{ scanned: number; published: number; queued: number; duplicates: number }> {
    const feed = await fetchRssWithRetry(source.url, 1);
    const items = (feed.items ?? []).slice(0, maxItems);

    let published = 0;
    let queued = 0;
    let duplicates = 0;

    for (const item of items) {
      const rawLink = String(item.link ?? '').trim();
      const title = stripHtml(String(item.title ?? ''));
      if (!rawLink || !title) continue;

      const canonicalUrl = normalizeCanonicalUrl(rawLink);
      const dedup = detectDuplicateOrRelated(canonicalUrl, title, existingArticles);

      if (dedup.isExactDuplicate) {
        duplicates++;
        continue;
      }

      const description = stripHtml(
        String(item.contentSnippet ?? item.summary ?? item.content ?? '')
      );

      const [ai, extractedImage] = await Promise.all([
        geminiService.processArticle({
          title,
          description,
          sourceName: source.name,
          defaultCategorySlug: source.defaultCategorySlug,
          sourceCredibilityScore: source.credibilityScore,
        }),
        extractArticleImage(item, rawLink, source.name),
      ]);

      const id = crypto.createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 20);
      const slug = `${slugifyTitle(title)}-${id.slice(0, 6)}`;
      const publishedAt = item.isoDate || item.pubDate || new Date().toISOString();
      const wordCount = Math.max(80, description.split(/\s+/).length);
      const readingTimeMinutes = Math.max(2, Math.min(8, Math.ceil(wordCount / 180)));

      const shouldAutoPublish =
        ai.aiAvailable &&
        source.trustedForAutoPublish &&
        !ai.requiresHumanReview &&
        ai.confidenceScore >= env.AUTO_PUBLISH_MIN_CONFIDENCE;

      const status = shouldAutoPublish ? 'published' : 'pending_review';

      let crossSourceCount = 1;
      let relatedSources: string[] = [];
      if (dedup.isSimilarStory && dedup.matchedArticle) {
        crossSourceCount = (dedup.matchedArticle.crossSourceCount ?? 1) + 1;
        relatedSources = Array.from(
          new Set([
            ...(dedup.matchedArticle.relatedSources ?? []),
            dedup.matchedArticle.sourceName,
          ])
        );
      }

      const article: Article = {
        id,
        slug,
        canonicalUrl,
        originalUrl: rawLink,
        originalTitle: title,
        originalDescription: description.slice(0, 600),
        originalLanguage: ai.originalLanguage,
        aiSummary: ai.aiSummary,
        highlights: ai.highlights,
        importantFacts: ai.importantFacts,
        keywords: ai.keywords,
        entities: ai.entities,
        categorySlug: ai.categorySlug,
        categoryName: ai.categoryName,
        sourceId: source.id,
        sourceName: source.name,
        sourceDomain: source.domain,
        author: item.creator ? String(item.creator) : undefined,
        imageUrl: extractedImage.imageUrl,
        imageSource: extractedImage.imageSource,
        imageAttribution: extractedImage.imageAttribution,
        publishedAt: new Date(publishedAt).toISOString(),
        collectedAt: new Date().toISOString(),
        readingTimeMinutes,
        status,
        isBreaking: false,
        isFeatured: published === 0 && status === 'published',
        isTrending: crossSourceCount > 1,
        views: 0,
        crossSourceCount,
        relatedSources,
        aiMetadata: {
          confidenceScore: ai.confidenceScore,
          credibilityTier: ai.credibilityTier,
          requiresHumanReview: ai.requiresHumanReview,
          reviewReason: ai.reviewReason,
          processedAt: new Date().toISOString(),
          modelUsed: ai.modelUsed,
        },
        availableLanguages: [ai.originalLanguage],
        translations: {},
      };

      await articleRepository.saveArticle(article);
      existingArticles.unshift(article);

      if (status === 'published') {
        published++;
      } else {
        queued++;
      }
    }

    return {
      scanned: items.length,
      published,
      queued,
      duplicates,
    };
  }
}

export const collectorService = new CollectorService();
