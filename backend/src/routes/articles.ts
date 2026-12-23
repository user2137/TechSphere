import { Router } from 'express';
import { z } from 'zod';
import { CATEGORIES } from '@techsphere/shared';
import { articleRepository } from '../services/articleRepository';

const router = Router();

router.get('/categories', (_req, res) => {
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

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/articles/:slug', async (req, res, next) => {
  try {
    const article = await articleRepository.getBySlug(req.params.slug);
    if (!article || article.status !== 'published') {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    await articleRepository.incrementViews(article.id);
    res.json({ article });
  } catch (err) {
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
