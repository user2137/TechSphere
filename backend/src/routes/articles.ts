import { Router } from 'express';
import { z } from 'zod';
import { CATEGORIES } from '@techsphere/shared';
import { articleRepository, sanitizeFirestoreError } from '../services/articleRepository';
import { logEvent } from '../utils/logger';

const router = Router();

const PUBLIC_ARTICLES_CDN_CACHE =
  'public, max-age=0, s-maxage=1800, stale-while-revalidate=3600, stale-if-error=86400';
const PUBLIC_CATEGORIES_CDN_CACHE =
  'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=86400';

function isFirestoreAvailabilityError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('unavailable') ||
    msg.includes('deadline_exceeded')
  );
}

router.get('/categories', (_req, res) => {
  res.set('Cache-Control', PUBLIC_CATEGORIES_CDN_CACHE);
  res.json({ categories: CATEGORIES });
});

router.get('/articles', async (req, res, next) => {
  try {
    const querySchema = z.object({
      category: z.string().optional(),
      search: z.string().optional(),
      sort: z.enum(['latest', 'trending', 'popular']).default('latest'),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(50).default(12),
    });

    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      res.set('Cache-Control', 'no-store');
      res.status(400).json({ error: 'Invalid query parameters', details: parsed.error.flatten() });
      return;
    }

    const result = await articleRepository.listArticles({
      categorySlug: parsed.data.category,
      search: parsed.data.search,
      sort: parsed.data.sort,
      status: 'published',
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
    });

    if (result.servingSource) {
      res.set('X-TechSphere-DB', result.servingSource);
    }
    if (result.isStale) {
      res.set('X-TechSphere-Stale', '1');
      res.set(
        'Cache-Control',
        'public, max-age=0, s-maxage=300, stale-while-revalidate=3600, stale-if-error=86400'
      );
    } else {
      res.set('Cache-Control', PUBLIC_ARTICLES_CDN_CACHE);
    }
    res.json(result);
  } catch (err) {
    res.set('Cache-Control', 'no-store');
    if (isFirestoreAvailabilityError(err)) {
      logEvent('error', 'api', 'Firestore unavailable while listing articles', {
        error: sanitizeFirestoreError(err),
      });
      res.status(503).json({ error: 'News database temporarily unavailable. Please retry shortly.' });
      return;
    }
    next(err);
  }
});

router.get('/articles/:slug', async (req, res, next) => {
  try {
    const { article, servingSource } = await articleRepository.getBySlugWithSource(req.params.slug);
    if (!article || article.status !== 'published') {
      res.set('Cache-Control', 'no-store');
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    // View increment failure must never block public article delivery; skipped on secondary failover
    if (servingSource === 'primary') {
      await articleRepository.incrementViews(article.id).catch(() => {});
    }
    res.set('X-TechSphere-DB', servingSource);
    res.set('Cache-Control', PUBLIC_ARTICLES_CDN_CACHE);
    res.json({ article });
  } catch (err) {
    res.set('Cache-Control', 'no-store');
    if (isFirestoreAvailabilityError(err)) {
      logEvent('error', 'api', 'Firestore unavailable while fetching article', {
        error: sanitizeFirestoreError(err),
      });
      res.status(503).json({ error: 'News database temporarily unavailable. Please retry shortly.' });
      return;
    }
    next(err);
  }
});

router.post('/newsletter/subscribe', async (req, res, next) => {
  try {
    const body = z.object({ email: z.string().email() }).safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    await articleRepository.subscribeNewsletter(body.data.email);
    res.json({ ok: true, message: 'Subscribed to TechSphere Daily Briefing.' });
  } catch (err) {
    next(err);
  }
});

export default router;
