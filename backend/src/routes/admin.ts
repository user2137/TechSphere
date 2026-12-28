import { Router } from 'express';
import { z } from 'zod';
import { NewsSource } from '@techsphere/shared';
import { requireAdmin } from '../middleware/auth';
import { articleRepository } from '../services/articleRepository';
import { aiQueueService } from '../services/aiQueueService';
import { collectorService } from '../services/collectorService';
import { geminiService } from '../services/geminiService';
import { replicationService } from '../services/replicationService';
import { retentionService } from '../services/retentionService';
import { dailyPublishCap } from '../services/dailyPublishCapService';
import { getRecentLogs } from '../utils/logger';
import { env } from '../config/env';

const router = Router();

router.use(requireAdmin);

router.get('/stats', async (_req, res, next) => {
  try {
    const [baseStats, aiQueue, retention, gemini, dailyCap] = await Promise.all([
      articleRepository.getDashboardStats(),
      aiQueueService.getQueueStats(),
      retentionService.getRetentionState(),
      geminiService.getHealthStatus(),
      dailyPublishCap.getMetricsSafe(),
    ]);
    const stats = {
      ...baseStats,
      retention,
      dailyCap: dailyCap ?? undefined,
      aiQueue,
      geminiHealth: {
        configured: gemini.configured,
        status: gemini.status,
        model: gemini.model,
        circuitOpen: gemini.circuitOpen,
        lastError: gemini.lastError,
      },
      automation: {
        ...baseStats.automation,
        nextScheduledExecution: process.env.VERCEL
          ? 'Managed by Vercel Cron & GitHub Actions'
          : 'Local dev scheduler',
      },
    };
    res.json({ stats });
  } catch (err) {
    next(err);
  }
});

const sanitizeError = (message?: string, maxLength = 300): string => {
  if (!message) return 'Unknown error';
  const redacted = message
    .replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]')
    .replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
  return redacted.length > maxLength ? `${redacted.slice(0, maxLength)}…` : redacted;
};

router.get('/automation', async (req, res, next) => {
  try {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 20);
    const [aiQueue, failedJobs, gemini, replication] = await Promise.all([
      aiQueueService.getQueueStats(),
      aiQueueService.getFailedJobs(page, pageSize),
      geminiService.getHealthStatus(),
      replicationService.getStatus(),
    ]);
    res.json({
      automation: {
        aiQueue,
        failedJobs,
        gemini: {
          configured: gemini.configured,
          status: gemini.status,
          model: gemini.model,
          circuitOpen: gemini.circuitOpen,
          lastError: sanitizeError(gemini.lastError),
          quotaOrRateLimitHint: /quota|billing|rate limit|resource_exhausted/i.test(
            sanitizeError(gemini.lastError)
          ),
        },
        replication: {
          backlog: replication.backlog ?? 0,
          lastSyncedAt: replication.lastSyncedAt,
          inSync: replication.inSync ?? null,
          countDiff: replication.countDiff ?? null,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/health', async (_req, res, next) => {
  try {
    const [baseStats, aiQueue, geminiConnectivity, secondaryFirestore, replication] =
      await Promise.all([
        articleRepository.getDashboardStats(),
        aiQueueService.getQueueStats(),
        geminiService.checkConnectivity(false),
        articleRepository.checkSecondaryFirestoreHealth(),
        replicationService.getStatus(),
      ]);
    res.json({
      apiHealth: 'ok',
      gemini: {
        ...geminiService.getHealthStatus(),
        connectivity: geminiConnectivity,
      },
      secondaryFirestore,
      replication,
      rssSources: {
        totalSources: baseStats.totalSources,
        activeSources: baseStats.activeSources,
        successfulSources: baseStats.successfulSources ?? 0,
        failedSources: baseStats.failedSources ?? 0,
      },
      aiQueue,
      publishedArticles: baseStats.publishedArticles,
      automation: baseStats.automation,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/articles', async (req, res, next) => {
  try {
    const status = (req.query.status as 'pending_review' | 'published' | 'rejected' | 'all') || 'all';
    const page = Number(req.query.page || 1);
    const result = await articleRepository.listArticles({
      status,
      page,
      pageSize: 50,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.patch('/articles/:id/status', async (req, res, next) => {
  try {
    const body = z
      .object({
        status: z.enum(['published', 'pending_review', 'rejected', 'draft']),
        isBreaking: z.boolean().optional(),
        isFeatured: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Invalid status update payload' });
      return;
    }

    const updated = await articleRepository.updateArticle(req.params.id, body.data);
    if (!updated) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    res.json({ article: updated });
  } catch (err) {
    next(err);
  }
});

router.get('/sources', async (_req, res, next) => {
  try {
    const sources = await articleRepository.listSources();
    res.json({ sources });
  } catch (err) {
    next(err);
  }
});

router.post('/sources', async (req, res, next) => {
  try {
    const schema = z.object({
      id: z.string().min(2).max(50),
      name: z.string().min(2).max(80),
      type: z.enum(['rss', 'api']).default('rss'),
      url: z.string().url(),
      domain: z.string().min(3),
      defaultCategorySlug: z.string().min(2),
      language: z.string().default('en'),
      trustedForAutoPublish: z.boolean().default(false),
      credibilityScore: z.number().min(0).max(1).default(0.8),
      enabled: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid source configuration', details: parsed.error.flatten() });
      return;
    }

    const source: NewsSource = {
      ...parsed.data,
      articlesCollected: 0,
    };
    const saved = await articleRepository.saveSource(source);
    res.status(201).json({ source: saved });
  } catch (err) {
    next(err);
  }
});

router.patch('/sources/:id', async (req, res, next) => {
  try {
    const sources = await articleRepository.listSources();
    const existing = sources.find((s) => s.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Source not found' });
      return;
    }
    const saved = await articleRepository.saveSource({
      ...existing,
      enabled: req.body.enabled ?? existing.enabled,
      trustedForAutoPublish:
        req.body.trustedForAutoPublish ?? existing.trustedForAutoPublish,
    });
    res.json({ source: saved });
  } catch (err) {
    next(err);
  }
});

router.post('/collect', async (_req, res, next) => {
  try {
    const result = await collectorService.runIngestion(8, true);
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.post('/process-ai', async (_req, res, next) => {
  try {
    const result = await aiQueueService.processBatch();
    await articleRepository.recordAutomationRun('ai', { ...result });
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.post('/replicate-backfill', async (_req, res, next) => {
  try {
    const result = await replicationService.runFullBackfill();
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.post('/replicate-reconcile', async (_req, res, next) => {
  try {
    const result = await replicationService.reconcilePendingReplication(50);
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.get('/retention', async (_req, res, next) => {
  try {
    const state = await retentionService.getRetentionState();
    res.json({ retention: state });
  } catch (err) {
    next(err);
  }
});

const retentionRunSchema = z.object({
  dryRun: z.boolean().default(false),
  retentionDays: z.coerce.number().int().min(1).max(365).optional(),
  batchSize: z.coerce.number().int().min(1).max(500).optional(),
});

router.post('/retention/run', async (req, res, next) => {
  try {
    const parsed = retentionRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid retention run payload' });
      return;
    }
    const { dryRun = false, retentionDays, batchSize } = parsed.data;
    const result = await retentionService.runCleanup(retentionDays ?? env.RETENTION_DAYS, dryRun, batchSize ?? 100);
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.post('/gemini/probe', async (_req, res, next) => {
  try {
    const result = await geminiService.probeGeneration();
    res.json({ probe: result });
  } catch (err) {
    next(err);
  }
});

const runBatchSchema = z.object({
  maxJobs: z.coerce.number().int().min(1).max(3),
});

router.post('/ai/run-batch', async (req, res, next) => {
  try {
    const parsed = runBatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'maxJobs must be an integer from 1 to 3' });
      return;
    }
    // Pre-execute: verify active Firestore + daily counter availability; stop if unavailable.
    const capBefore = await dailyPublishCap.getMetricsSafe();
    if (!capBefore || !capBefore.counterAvailable) {
      res.status(423).json({
        error: 'Daily publishing counter unavailable (fail-closed); not starting test batch.',
        cap: capBefore,
      });
      return;
    }
    const result = await aiQueueService.runBoundedTestBatch(parsed.data.maxJobs);
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

router.get('/logs', (_req, res) => {
  res.json({ logs: getRecentLogs(150) });
});

export default router;
