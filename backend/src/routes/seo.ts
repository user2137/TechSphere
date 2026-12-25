import { Router } from 'express';
import { CATEGORIES } from '@techsphere/shared';
import { env } from '../config/env';
import { articleRepository } from '../services/articleRepository';

const router = Router();
const SITE = env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');

router.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: ${SITE}/sitemap.xml\n`
  );
});

router.get('/sitemap.xml', async (_req, res, next) => {
  try {
    const base = SITE;
    const articles = await articleRepository.listArticles({
      status: 'published',
      pageSize: 200,
    });

    const urls: string[] = [
      `<url><loc>${base}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>`,
      ...CATEGORIES.map(
        (c) =>
          `<url><loc>${base}/category/${c.slug}</loc><changefreq>hourly</changefreq><priority>0.8</priority></url>`
      ),
      ...articles.items.map(
        (a) =>
          `<url><loc>${base}/news/${a.slug}</loc><lastmod>${a.publishedAt}</lastmod><changefreq>daily</changefreq><priority>0.7</priority></url>`
      ),
    ];

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
    res.type('application/xml').send(xml);
  } catch (err) {
    next(err);
  }
});

export default router;
