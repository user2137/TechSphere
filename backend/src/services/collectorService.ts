import Parser from 'rss-parser';
import crypto from 'crypto';
import { Article, CATEGORIES, CATEGORY_BY_SLUG, NewsSource } from '@techsphere/shared';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { articleRepository } from './articleRepository';
import { aiQueueService } from './aiQueueService';
import { detectDuplicateOrRelated, normalizeCanonicalUrl, slugifyTitle } from './dedupService';
import { extractArticleImage } from './imageService';
import { evaluateTechRelevance } from './relevanceFilter';

const rssParser = new Parser({
  timeout: 10000,
  customFields: {
    item: ['media:content', 'media:thumbnail', 'media:group', 'itunes:image'],
  },
  headers: {
    'User-Agent': 'TechSphere-NewsAggregator/1.0 (+https://techsphere.news)',
    Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  },
});

export interface IngestionRunResult {
  sourcesChecked: number;
  sourcesSkippedCooldown: number;
  itemsScanned: number;
  newArticlesQueuedForAi: number;
  filteredIrrelevant: number;
  duplicatesSkipped: number;
  errors: number;
}

const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&nbsp;': ' ',
  '&ndash;': '–',
  '&mdash;': '—',
  '&lsquo;': '‘',
  '&rsquo;': '’',
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&hellip;': '…',
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&(?:amp|lt|gt|quot|apos|#39|nbsp|ndash|mdash|lsquo|rsquo|ldquo|rdquo|hellip);/gi, (m) => {
      return NAMED_ENTITIES[m.toLowerCase()] ?? m;
    });
}

function stripHtml(html = ''): string {
  const withoutTags = html.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

const ADULT_CONTENT_REGEX =
  /\b(porn|pornography|nsfw|xxx|erotic|erotica|nude|nudity|onlyfans|pervert|sexually\s+explicit|fetish|hentai|escort|camgirl|adult\s+film)\b/i;

function isAdultOrExplicitContent(title: string, description: string): boolean {
  return ADULT_CONTENT_REGEX.test(`${title} ${description}`);
}

function normalizePublishedDate(rawDate: unknown, fallbackIso: string): string {
  if (!rawDate) return fallbackIso;
  const parsed = new Date(String(rawDate));
  if (Number.isNaN(parsed.getTime())) return fallbackIso;
  // Clamp future dates (>24h ahead) to current collection time
  if (parsed.getTime() > Date.now() + 24 * 3600 * 1000) {
    return fallbackIso;
  }
  return parsed.toISOString();
}

function extractHttpStatus(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/\b(403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

async function fetchArticleDetailsFromPage(
  articleUrl: string
): Promise<{ description: string; author?: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(articleUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    clearTimeout(timer);
    if (!res.ok) return { description: '' };
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return { description: '' };

    const reader = res.body?.getReader();
    if (!reader) return { description: '' };
    let html = '';
    const decoder = new TextDecoder();
    while (html.length < 180000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
    }
    reader.cancel().catch(() => {});

    const metaDescMatch =
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i) ||
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
    const metaDesc = metaDescMatch?.[1] ? stripHtml(metaDescMatch[1]) : '';

    const authorMatch =
      html.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']author["']/i);
    const author = authorMatch?.[1] ? stripHtml(authorMatch[1]).slice(0, 120) : undefined;

    const scope =
      html.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ||
      html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ||
      html;

    const paragraphs = Array.from(scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi))
      .map((m) => stripHtml(m[1]))
      .filter(
        (p) =>
          p.length >= 60 &&
          !/cookie|subscribe|sign up|privacy policy|all rights reserved|get the best of|every weekday and/i.test(p)
      );

    // Collect concise publisher context (never full copyrighted article bodies) for AI summary grounding
    const combined = paragraphs.slice(0, 6).join('\n\n').slice(0, 2400);
    return {
      description: combined.length >= metaDesc.length ? combined : metaDesc,
      author,
    };
  } catch {
    return { description: '' };
  }
}

async function fetchRssWithRetry(url: string, retries = 2): Promise<Parser.Output<Record<string, unknown>>> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return (await rssParser.parseURL(url)) as unknown as Parser.Output<Record<string, unknown>>;
    } catch (err) {
      lastError = err;
      const status = extractHttpStatus(err);
      // Do not retry permanent 403/404 blocks
      if (status === 403 || status === 404) {
        throw err;
      }
      const isRetryable = status === 429 || (status !== null && status >= 500) || status === null;
      if (isRetryable && attempt < retries) {
        const jitter = Math.floor(Math.random() * 400);
        const backoffMs = (status === 429 ? 1500 : 700) * Math.pow(2, attempt) + jitter;
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

class CollectorService {
  private isRunning = false;

  private isSourceInCooldown(source: NewsSource): boolean {
    if (!source.lastFetchedAt) return false;
    const lastTs = new Date(source.lastFetchedAt).getTime();
    if (Number.isNaN(lastTs)) return false;

    const cooldownMinutes =
      source.lastStatus === 'error'
        ? Math.max(env.SOURCE_COOLDOWN_MINUTES, 60)
        : env.SOURCE_COOLDOWN_MINUTES;

    return Date.now() - lastTs < cooldownMinutes * 60_000;
  }

  async runIngestion(maxItemsPerSource = 10, ignoreCooldown = false): Promise<IngestionRunResult> {
    const deadline = Date.now() + 200_000; // stay inside Vercel serverless time limit
    const lockOwner = `collect-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (this.isRunning || !(await articleRepository.acquireAutomationLock('collect', 240_000, lockOwner))) {
      logEvent('warn', 'collector', 'Ingestion run skipped because another run is in progress.');
      return {
        sourcesChecked: 0,
        sourcesSkippedCooldown: 0,
        itemsScanned: 0,
        newArticlesQueuedForAi: 0,
        filteredIrrelevant: 0,
        duplicatesSkipped: 0,
        errors: 0,
      };
    }

    this.isRunning = true;
    const summary: IngestionRunResult = {
      sourcesChecked: 0,
      sourcesSkippedCooldown: 0,
      itemsScanned: 0,
      newArticlesQueuedForAi: 0,
      filteredIrrelevant: 0,
      duplicatesSkipped: 0,
      errors: 0,
    };

    try {
      const sources = await articleRepository.listSources();
      const enabledSources = sources
        .filter((s) => s.enabled)
        .sort((a, b) => (a.lastFetchedAt ?? '').localeCompare(b.lastFetchedAt ?? ''));

      const rawDueSources: NewsSource[] = [];
      for (const s of enabledSources) {
        if (!ignoreCooldown && this.isSourceInCooldown(s)) {
          summary.sourcesSkippedCooldown++;
        } else {
          rawDueSources.push(s);
        }
      }

      // Interleave due sources round-robin by category so every category receives fresh stories
      const buckets = new Map<string, NewsSource[]>();
      for (const s of rawDueSources) {
        const list = buckets.get(s.defaultCategorySlug) ?? [];
        list.push(s);
        buckets.set(s.defaultCategorySlug, list);
      }
      const dueSources: NewsSource[] = [];
      let added = true;
      while (added) {
        added = false;
        for (const list of buckets.values()) {
          const next = list.shift();
          if (next) {
            dueSources.push(next);
            added = true;
          }
        }
      }

      const existingArticles = await articleRepository.getAllPublishedForDedup();
      const checkedUrlsInRun = new Set<string>(existingArticles.map((a) => a.canonicalUrl));

      const BATCH_SIZE = 6;
      for (let i = 0; i < dueSources.length; i += BATCH_SIZE) {
        if (Date.now() > deadline) break;
        const batch = dueSources.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (source) => {
            summary.sourcesChecked++;
            try {
              const result = await this.collectFromSource(
                source,
                existingArticles,
                checkedUrlsInRun,
                maxItemsPerSource,
                deadline
              );
              summary.itemsScanned += result.scanned;
              summary.newArticlesQueuedForAi += result.queuedForAi;
              summary.filteredIrrelevant += result.filteredIrrelevant;
              summary.duplicatesSkipped += result.duplicates;

              await articleRepository.saveSource({
                ...source,
                lastFetchedAt: new Date().toISOString(),
                lastStatus: 'ok',
                lastError: '',
                articlesCollected: source.articlesCollected + result.queuedForAi,
              });
            } catch (err) {
              summary.errors++;
              const status = extractHttpStatus(err);
              const message = err instanceof Error ? err.message : String(err);
              const level = status === 403 ? 'warn' : 'error';
              logEvent(level, 'collector', `Failed to collect from ${source.name}`, {
                sourceId: source.id,
                httpStatus: status ?? undefined,
                error: message,
              });
              await articleRepository.saveSource({
                ...source,
                lastFetchedAt: new Date().toISOString(),
                lastStatus: 'error',
                lastError: message,
              });
            }
          })
        );
      }

      await articleRepository.recordAutomationRun('ingestion', { ...summary });
      logEvent('info', 'collector', 'Ingestion cycle completed', { ...summary });
      return summary;
    } finally {
      this.isRunning = false;
      await articleRepository.releaseAutomationLock('collect', lockOwner).catch(() => {});
    }
  }

  private async collectFromSource(
    source: NewsSource,
    existingArticles: Article[],
    checkedUrlsInRun: Set<string>,
    maxItems: number,
    deadline: number
  ): Promise<{
    scanned: number;
    queuedForAi: number;
    filteredIrrelevant: number;
    duplicates: number;
  }> {
    const feed = await fetchRssWithRetry(source.url, 1);
    const items = (feed.items ?? []).slice(0, maxItems);

    let queuedForAi = 0;
    let filteredIrrelevant = 0;
    let duplicates = 0;

    const ITEM_BATCH_SIZE = 5;
    for (let i = 0; i < items.length; i += ITEM_BATCH_SIZE) {
      if (Date.now() > deadline) break;
      const batch = items.slice(i, i + ITEM_BATCH_SIZE);
      await Promise.all(
        batch.map(async (item) => {
          const rawLink = String(item.link ?? '').trim();
          const title = stripHtml(String(item.title ?? ''));
          if (Date.now() > deadline) return;
          if (!/^https?:\/\//i.test(rawLink) || !title) return;

          const canonicalUrl = normalizeCanonicalUrl(rawLink);
          if (checkedUrlsInRun.has(canonicalUrl)) {
            duplicates++;
            return;
          }

          const dedup = detectDuplicateOrRelated(canonicalUrl, title, existingArticles);
          if (dedup.isExactDuplicate || (await articleRepository.getByCanonicalUrl(canonicalUrl))) {
            checkedUrlsInRun.add(canonicalUrl);
            duplicates++;
            return;
          }
          checkedUrlsInRun.add(canonicalUrl);

          const rawCandidates = [
            item['content:encoded'],
            item.content,
            item.summary,
            item.contentSnippet,
          ]
            .map((v) => (typeof v === 'string' ? stripHtml(v) : ''))
            .filter(Boolean)
            .sort((a, b) => b.length - a.length);
          let description = (rawCandidates[0] ?? '').slice(0, 4000);
          if (isAdultOrExplicitContent(title, description)) {
            filteredIrrelevant++;
            return;
          }

          const relevanceInitial = evaluateTechRelevance(title, description, source.defaultCategorySlug);
          if (!relevanceInitial.relevant) {
            filteredIrrelevant++;
            return;
          }

          const [pageDetails, extractedImage] = await Promise.all([
            description.length < 700
              ? fetchArticleDetailsFromPage(rawLink)
              : Promise.resolve({ description: '', author: undefined }),
            extractArticleImage(item, rawLink, source.name),
          ]);
          if (pageDetails.description.length > description.length) {
            description = pageDetails.description;
          }
          const resolvedAuthor =
            (item.creator ? stripHtml(String(item.creator)).slice(0, 120) : undefined) ||
            pageDetails.author ||
            undefined;
          if (isAdultOrExplicitContent(title, description)) {
            filteredIrrelevant++;
            return;
          }

          const id = crypto.createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 20);
          const slug = `${slugifyTitle(title)}-${id.slice(0, 6)}`;
          const collectedAt = new Date().toISOString();
          const publishedAt = normalizePublishedDate(item.isoDate || item.pubDate, collectedAt);
          const wordCount = Math.max(80, description.split(/\s+/).length);
          const readingTimeMinutes = Math.max(2, Math.min(8, Math.ceil(wordCount / 180)));

          const resolvedCat =
            CATEGORY_BY_SLUG.get(source.defaultCategorySlug) ??
            CATEGORY_BY_SLUG.get('technology') ??
            CATEGORIES[0];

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
            originalLanguage: 'en',
            aiSummary: description || title,
            highlights: [],
            importantFacts: [],
            keywords: [resolvedCat.name, source.name],
            entities: { companies: [], technologies: [] },
            categorySlug: resolvedCat.slug,
            categoryName: resolvedCat.name,
            sourceId: source.id,
            sourceName: source.name,
            sourceDomain: source.domain,
            author: resolvedAuthor,
            imageUrl: extractedImage.imageUrl,
            imageSource: extractedImage.imageSource,
            imageAttribution: extractedImage.imageAttribution,
            publishedAt,
            collectedAt,
            readingTimeMinutes,
            status: 'pending_review',
            isBreaking: false,
            isFeatured: false,
            isTrending: crossSourceCount > 1,
            views: 0,
            crossSourceCount,
            relatedSources,
            aiMetadata: {
              confidenceScore: 0.4,
              credibilityTier: 'review_required',
              requiresHumanReview: true,
              reviewReason: 'Queued for AI editorial processing',
              processedAt: collectedAt,
              modelUsed: 'pending-ai',
            },
            availableLanguages: ['en'],
            translations: {},
          };

          await articleRepository.saveArticle(article);
          await aiQueueService.enqueueArticle(article);
          existingArticles.unshift(article);
          queuedForAi++;
        })
      );
    }

    return {
      scanned: items.length,
      queuedForAi,
      filteredIrrelevant,
      duplicates,
    };
  }
}

export const collectorService = new CollectorService();
