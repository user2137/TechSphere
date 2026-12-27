import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config/env';
import { initFirebase, isFirebaseReady, isSecondaryFirebaseReady } from './config/firebase';
import { logEvent } from './utils/logger';
import articlesRouter from './routes/articles';
import authRouter from './routes/auth';
import userRouter from './routes/user';
import adminRouter from './routes/admin';
import seoRouter from './routes/seo';
import { startScheduler } from './services/schedulerService';
import { articleRepository } from './services/articleRepository';
import { collectorService } from './services/collectorService';
import { aiQueueService } from './services/aiQueueService';
import { geminiService } from './services/geminiService';
import { newsDbCoordinator } from './services/newsDbCoordinator';
import { replicationService } from './services/replicationService';
import { retentionService } from './services/retentionService';

initFirebase();

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin: env.FRONTEND_URL.split(',').map((o) => o.trim().replace(/\/$/, '')),
    credentials: true,
    exposedHeaders: ['X-TechSphere-Stale', 'X-TechSphere-DB'],
  })
);
app.use(express.json({ limit: '1mb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

app.use('/api', apiLimiter);

function isCronAuthorized(req: express.Request): boolean {
  if (!env.CRON_SECRET) return false;
  const bearer = req.headers.authorization === `Bearer ${env.CRON_SECRET}`;
  const headerSecret = req.headers['x-cron-secret'] === env.CRON_SECRET;
  return bearer || headerSecret;
}

app.get('/api/health', async (req, res) => {
  const checkGemini = req.query.checkGemini === 'true';
  const [geminiConnectivity, firestoreHealth, secondaryFirestoreHealth, replication, automation] =
    await Promise.all([
      checkGemini ? geminiService.checkConnectivity(true) : Promise.resolve(undefined),
      articleRepository.checkFirestoreHealth(),
      articleRepository.checkSecondaryFirestoreHealth(),
      replicationService.getStatus().catch(() => undefined),
      articleRepository.getAutomationState().catch(() => undefined),
    ]);

  const primaryHealthy = !firestoreHealth.initialized || firestoreHealth.reachable;
  const secondaryFailoverHealthy =
    secondaryFirestoreHealth.failoverEnabled && secondaryFirestoreHealth.reachable;
  const isHealthy = primaryHealthy || secondaryFailoverHealthy;
  const circuit = newsDbCoordinator.getCircuitStatus();

  res.status(isHealthy ? 200 : 503).json({
    status:
      circuit.operatingMode === 'normal'
        ? 'ok'
        : circuit.operatingMode === 'secondary_failover' ||
            circuit.operatingMode === 'primary_recovery'
          ? 'failover'
          : 'degraded',
    operatingMode: circuit.operatingMode,
    activeNewsDatabase: circuit.activeNewsDatabase,
    circuitBreaker: circuit,
    service: 'techsphere-backend',
    environment: process.env.VERCEL ? 'vercel-serverless' : env.NODE_ENV,
    firebaseInitialized: firestoreHealth.initialized,
    firebaseReady: firestoreHealth.reachable,
    firestore: firestoreHealth,
    secondaryFirestore: secondaryFirestoreHealth,
    replication,
    geminiConfigured: geminiService.getHealthStatus().configured,
    geminiHealth: geminiService.getHealthStatus(),
    geminiConnectivity,
    automation: automation ?? null,
    timestamp: new Date().toISOString(),
  });
});

// Called by Vercel Cron or external cloud scheduler (GitHub Actions), authenticated via CRON_SECRET
app.get('/api/cron/collect', async (req, res, next) => {
  if (!isCronAuthorized(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    if (!isFirebaseReady() && !isSecondaryFirebaseReady()) {
      throw new Error('Firebase is not configured');
    }
    const result = await collectorService.runIngestion(8);
    res.json({ ok: true, activeNewsDatabase: newsDbCoordinator.getActiveNewsDb()?.role ?? 'none', result });
  } catch (err) {
    next(err);
  }
});

// Dedicated serverless AI queue worker endpoint
app.get('/api/cron/process-ai', async (req, res, next) => {
  if (!isCronAuthorized(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    if (!isFirebaseReady() && !isSecondaryFirebaseReady()) {
      throw new Error('Firebase is not configured');
    }
    const result = await aiQueueService.processBatch(env.AI_QUEUE_BATCH_SIZE, 200_000);
    const reconcile = await replicationService.reconcilePendingReplication(25).catch(() => null);
    await articleRepository.recordAutomationRun('ai', { ...result, reconcile });
    res.json({
      ok: true,
      activeNewsDatabase: newsDbCoordinator.getActiveNewsDb()?.role ?? 'none',
      result,
      reconcile,
    });
  } catch (err) {
    next(err);
  }
});

// Scheduled article retention cleanup (7-day expiry), authenticated via CRON_SECRET
app.get('/api/cron/retention', async (req, res, next) => {
  if (!isCronAuthorized(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    if (!isFirebaseReady() && !isSecondaryFirebaseReady()) {
      throw new Error('Firebase is not configured');
    }
    const result = await retentionService.runCleanup(env.RETENTION_DAYS, false, 100);
    await articleRepository.recordAutomationRun('retention', result as unknown as Record<string, unknown>);
    res.json({
      ok: true,
      activeNewsDatabase: newsDbCoordinator.getActiveNewsDb()?.role ?? 'none',
      result,
    });
  } catch (err) {
    next(err);
  }
});

app.use('/api', articlesRouter);
app.use('/api/auth', authRouter);
app.use('/api/users', userRouter);
app.use('/api/admin', adminRouter);
app.use('/', seoRouter);

app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    logEvent('error', 'api', 'Unhandled API error', {
      message: err.message,
      stack: env.NODE_ENV === 'development' ? err.stack : undefined,
    });
    res.status(500).json({ error: 'Internal server error' });
  }
);

// Local development server only; production runs exclusively on Vercel serverless functions
if (process.env.NODE_ENV === 'development' && !process.env.VERCEL) {
  app.listen(env.PORT, async () => {
    logEvent('info', 'api', `TechSphere API listening on port ${env.PORT} (local dev)`);
    startScheduler();
    try {
      const existing = await articleRepository.listArticles({ status: 'published', pageSize: 1 });
      if (existing.total === 0) {
        logEvent('info', 'collector', 'No published articles found; running initial live RSS collection.');
        await collectorService.runIngestion(10);
      }
    } catch (err) {
      logEvent('warn', 'collector', 'Initial startup collection failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export default app;
