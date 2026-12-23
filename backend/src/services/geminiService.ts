import { GoogleGenAI } from '@google/genai';
import {
  CATEGORIES,
  CATEGORY_BY_SLUG,
  CredibilityTier,
} from '@techsphere/shared';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { articleRepository } from './articleRepository';

export interface AiProcessedArticleResult {
  aiAvailable: boolean;
  originalLanguage: string;
  categorySlug: string;
  categoryName: string;
  aiSummary: string;
  highlights: string[];
  importantFacts: string[];
  keywords: string[];
  entities: {
    companies: string[];
    technologies: string[];
  };
  confidenceScore: number;
  credibilityTier: CredibilityTier;
  requiresHumanReview: boolean;
  reviewReason?: string;
  modelUsed: string;
}

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503]);

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as Record<string, unknown>;
  if (typeof record.status === 'number') return record.status;
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/\b(404|429|500|502|503)\b/);
  return match ? Number(match[1]) : null;
}

class GeminiService {
  private client: GoogleGenAI | null = null;
  private unavailableModels = new Set<string>();

  private getClient(): GoogleGenAI | null {
    if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY === 'your_gemini_api_key_here') {
      return null;
    }
    if (!this.client) {
      this.client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    }
    return this.client;
  }

  private getCandidateModels(): string[] {
    const all = [env.GEMINI_MODEL, ...env.geminiFallbackModelsList];
    return Array.from(new Set(all)).filter((m) => !this.unavailableModels.has(m));
  }

  private async generateWithRetry(
    client: GoogleGenAI,
    prompt: string,
    maxRetriesPerModel = 2
  ): Promise<{ text: string; modelUsed: string }> {
    const models = this.getCandidateModels();
    if (models.length === 0) {
      throw new Error('All configured Gemini models are marked unavailable.');
    }

    let lastError: unknown;

    for (const model of models) {
      for (let attempt = 0; attempt <= maxRetriesPerModel; attempt++) {
        try {
          articleRepository.incrementAiCalls(1);
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Gemini request timeout')), env.GEMINI_TIMEOUT_MS)
          );

          const response = await Promise.race([
            client.models.generateContent({ model, contents: prompt }),
            timeoutPromise,
          ]);

          return {
            text: (response.text ?? '').trim(),
            modelUsed: model,
          };
        } catch (err) {
          lastError = err;
          const status = extractHttpStatus(err);

          if (status === 404) {
            this.unavailableModels.add(model);
            logEvent('warn', 'ai', `Model ${model} returned 404; skipping in future calls.`);
            break;
          }

          const isTimeout = err instanceof Error && err.message.includes('timeout');
          const isRetryable = isTimeout || (status !== null && RETRYABLE_STATUS_CODES.has(status));

          if (isRetryable && attempt < maxRetriesPerModel) {
            const backoffMs = 800 * Math.pow(2, attempt);
            await new Promise((r) => setTimeout(r, backoffMs));
            continue;
          }

          break;
        }
      }
    }

    throw lastError ?? new Error('Gemini generation failed.');
  }

  async processArticle(input: {
    title: string;
    description: string;
    sourceName: string;
    defaultCategorySlug: string;
    sourceCredibilityScore: number;
  }): Promise<AiProcessedArticleResult> {
    const client = this.getClient();
    const validSlugs = CATEGORIES.map((c) => c.slug).join(', ');

    if (!client) {
      return this.queuedFallbackProcess(input, 'GEMINI_API_KEY not configured');
    }

    const prompt = `You are a senior technology news editor for TechSphere.
Analyze the following incoming technology news item and return ONLY valid JSON (no markdown fences).

Source: ${input.sourceName}
Title: ${input.title}
Description: ${input.description}

Allowed category slugs: ${validSlugs}

Rules:
- Never fabricate facts, statistics, quotes, or dates not present in the input.
- Write a detailed, comprehensive, neutral editorial news report in English (3 well-structured paragraphs separated by \\n\\n: 1) Core Announcement/Event, 2) Technical & Industry Context, 3) Broader Impact & What Comes Next).
- Extract 4-5 clear bullet highlights and 4-5 structured factual key points.
- Detect the original ISO 639-1 language code (e.g. "en", "es", "fr", "hi", "ja").
- Assign the single best matching categorySlug from the allowed list.
- Set requiresHumanReview to true if the content appears speculative, sensationalized, incomplete, or potentially sensitive.
- confidenceScore must be between 0.0 and 1.0 based on clarity and factual completeness of the input.

Return JSON matching this exact shape:
{
  "originalLanguage": "en",
  "categorySlug": "artificial-intelligence",
  "aiSummary": "...",
  "highlights": ["...", "..."],
  "importantFacts": ["...", "..."],
  "keywords": ["...", "..."],
  "entities": { "companies": ["..."], "technologies": ["..."] },
  "confidenceScore": 0.9,
  "requiresHumanReview": false,
  "reviewReason": ""
}`;

    try {
      const { text: rawText, modelUsed } = await this.generateWithRetry(client, prompt);
      const jsonText = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();

      const parsed = JSON.parse(jsonText) as Partial<AiProcessedArticleResult>;
      const resolvedCat =
        CATEGORY_BY_SLUG.get(parsed.categorySlug ?? '') ??
        CATEGORY_BY_SLUG.get(input.defaultCategorySlug) ??
        CATEGORIES[0];

      const confidence = Math.min(
        1,
        Math.max(0, Number(parsed.confidenceScore ?? input.sourceCredibilityScore))
      );

      const credibilityTier: CredibilityTier =
        input.sourceCredibilityScore >= 0.9 && confidence >= 0.8
          ? 'high'
          : confidence >= 0.65
            ? 'standard'
            : 'review_required';

      return {
        aiAvailable: true,
        originalLanguage: parsed.originalLanguage || 'en',
        categorySlug: resolvedCat.slug,
        categoryName: resolvedCat.name,
        aiSummary: parsed.aiSummary || input.description || input.title,
        highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 5) : [],
        importantFacts: Array.isArray(parsed.importantFacts)
          ? parsed.importantFacts.slice(0, 5)
          : [],
        keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 6) : [],
        entities: {
          companies: Array.isArray(parsed.entities?.companies)
            ? parsed.entities.companies.slice(0, 5)
            : [],
          technologies: Array.isArray(parsed.entities?.technologies)
            ? parsed.entities.technologies.slice(0, 5)
            : [],
        },
        confidenceScore: confidence,
        credibilityTier,
        requiresHumanReview: Boolean(parsed.requiresHumanReview) || confidence < 0.7,
        reviewReason: parsed.reviewReason || undefined,
        modelUsed,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      logEvent('warn', 'ai', 'Gemini processing unavailable; queuing article for review.', {
        error: reason,
        title: input.title,
      });
      return this.queuedFallbackProcess(input, reason);
    }
  }

  private queuedFallbackProcess(
    input: {
      title: string;
      description: string;
      sourceName: string;
      defaultCategorySlug: string;
    },
    reason: string
  ): AiProcessedArticleResult {
    const resolvedCat =
      CATEGORY_BY_SLUG.get(input.defaultCategorySlug) ??
      CATEGORY_BY_SLUG.get('technology') ??
      CATEGORIES[0];

    const cleanDesc = input.description
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      aiAvailable: false,
      originalLanguage: 'en',
      categorySlug: resolvedCat.slug,
      categoryName: resolvedCat.name,
      aiSummary: cleanDesc || input.title,
      highlights: [],
      importantFacts: [`Source: ${input.sourceName}`, `Category: ${resolvedCat.name}`],
      keywords: [resolvedCat.name, input.sourceName],
      entities: { companies: [], technologies: [] },
      confidenceScore: 0.4,
      credibilityTier: 'review_required',
      requiresHumanReview: true,
      reviewReason: `AI processing deferred: ${reason}`,
      modelUsed: 'pending-ai',
    };
  }
}

export const geminiService = new GeminiService();
