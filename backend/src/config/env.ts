import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

// Guard against local proxy env vars leaking into production serverless execution
if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
  for (const key of ['GOOGLE_GEMINI_BASE_URL', 'GEMINI_BASE_URL', 'HTTP_PROXY', 'HTTPS_PROXY']) {
    const val = process.env[key];
    if (val && (val.includes('127.0.0.1') || val.includes('localhost'))) {
      delete process.env[key];
    }
  }
}

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  ADMIN_EMAILS: z.string().default(''),
  ADMIN_USERNAME: z.string().optional(),
  ADMIN_PASSWORD_HASH: z.string().optional(),
  ADMIN_SESSION_SECRET: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_FALLBACK_MODELS: z.string().default('gemini-2.5-flash-lite'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(3000).max(60000).default(20000),
  AI_QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(5).default(2),
  AI_QUEUE_BATCH_SIZE: z.coerce.number().int().min(1).max(30).default(20),
  AI_RPM_LIMIT: z.coerce.number().int().min(1).max(120).default(12),
  SOURCE_COOLDOWN_MINUTES: z.coerce.number().int().min(1).max(1440).default(20),
  FIREBASE_SERVICE_ACCOUNT_PATH: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  SECONDARY_FIREBASE_PROJECT_ID: z.string().optional(),
  SECONDARY_FIREBASE_CLIENT_EMAIL: z.string().optional(),
  SECONDARY_FIREBASE_PRIVATE_KEY: z.string().optional(),
  ENABLE_SECONDARY_REPLICATION: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  ENABLE_SECONDARY_FAILOVER: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  NEWSAPI_KEY: z.string().optional(),
  GNEWS_API_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  ENABLE_CRON: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  INGESTION_CRON: z.string().default('10 */3 * * *'),
  AUTO_PUBLISH_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.75),
  RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  RETENTION_CLEANUP_CRON: z.string().default('0 * * * *'),
  DAILY_PUBLISH_CAP: z.coerce.number().int().min(1).max(1000).default(125),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  adminEmailsList: parsed.data.ADMIN_EMAILS
    .replace(/^["']|["']$/g, '')
    .split(',')
    .map((e) => e.trim().toLowerCase().replace(/^["']|["']$/g, ''))
    .filter(Boolean),
  geminiFallbackModelsList: parsed.data.GEMINI_FALLBACK_MODELS.split(',')
    .map((m) => m.trim())
    .filter(Boolean),
};
