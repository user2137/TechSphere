import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config/env';
import { initFirebase, isFirebaseReady } from './config/firebase';
import { logEvent } from './utils/logger';
import articlesRouter from './routes/articles';
import authRouter from './routes/auth';
import userRouter from './routes/user';
import adminRouter from './routes/admin';
import seoRouter from './routes/seo';
import { startScheduler } from './services/schedulerService';
import { articleRepository } from './services/articleRepository';
import { collectorService } from './services/collectorService';

initFirebase();

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin: env.FRONTEND_URL.split(',').map((o) => o.trim().replace(/\/$/, '')),
    credentials: true,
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

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'techsphere-backend',
    firebaseReady: isFirebaseReady(),
    geminiConfigured: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY !== 'your_gemini_api_key_here'),
    timestamp: new Date().toISOString(),
  });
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

if (process.env.NODE_ENV !== 'test') {
  app.listen(env.PORT, async () => {
    logEvent('info', 'api', `TechSphere API listening on port ${env.PORT}`);
    startScheduler();
    try {
      const existing = await articleRepository.listArticles({ status: 'published', pageSize: 1 });
      if (existing.total === 0) {
        logEvent('info', 'collector', 'No published articles found; running initial live RSS collection.');
        await collectorService.runIngestion(3);
      }
    } catch (err) {
      logEvent('warn', 'collector', 'Initial startup collection failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export default app;
