import { AiQueueJob, AiQueueStatus, Article, NewsSource } from '@techsphere/shared';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { articleRepository } from './articleRepository';
import { geminiService } from './geminiService';
import { isEligibleFailoverError, newsDbCoordinator } from './newsDbCoordinator';
import { dailyPublishCap } from './dailyPublishCapService';

const AI_QUEUE_COL = 'ai_processing_queue';
const DEFAULT_MAX_ATTEMPTS = 5;
const STALE_LOCK_MS = 5 * 60 * 1000;
const TRANSIENT_ERROR_PATTERN =
  /quota|billing|rate limit|resource_exhausted|timeout|econn|502|503|504|500/i;

/**
 * Decide whether a failed AI generation should be dead-lettered or deferred for
 * retry. Only genuine permanent authentication/permission errors are dead-lettered;
 * every transient-looking failure (quota, billing, rate limit, 5xx, timeouts,
 * "all models unavailable", network errors) is deferred for retry so an outage
 * does not permanently lose queued articles.
 */
export function shouldDeadLetterFailure(
  permanentError: boolean | undefined,
  errorMessage?: string
): boolean {
  const transientLike = TRANSIENT_ERROR_PATTERN.test(errorMessage || '');
  return Boolean(permanentError) && !transientLike;
}

const memoryQueue = new Map<string, AiQueueJob>();

export interface AiQueueBatchResult {
  recoveredStale: number;
  picked: number;
  completed: number;
  published: number;
  queuedForReview: number;
  deferred: number;
  retryScheduled: number;
  failed: number;
  skippedCircuitOpen: boolean;
  skippedLockActive?: boolean;
}

export function sanitizeErrorMessage(
  message: string | undefined,
  maxLength = 300
): string {
  if (!message) return 'Unknown error';
  const redacted = message
    .replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]')
    .replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
  return redacted.length > maxLength
    ? `${redacted.slice(0, maxLength)}…`
    : redacted;
}

class AiQueueService {
  private lastRequestAt = 0;
  private statsCache: {
    expiresAt: number;
    value: {
      pending: number;
      processing: number;
      completed: number;
      failed: number;
      retryScheduled: number;
    };
  } | null = null;

  private async saveJob(job: AiQueueJob): Promise<void> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      try {
        await active.db.collection(AI_QUEUE_COL).doc(job.id).set(job, { merge: true });
        newsDbCoordinator.recordSuccess(active.role);
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            await fallback.db.collection(AI_QUEUE_COL).doc(job.id).set(job, { merge: true });
            newsDbCoordinator.recordSuccess(fallback.role);
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }
    memoryQueue.set(job.id, job);
    this.statsCache = null;
  }

  private async getJob(id: string): Promise<AiQueueJob | null> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (active) {
      try {
        const doc = await active.db.collection(AI_QUEUE_COL).doc(id).get();
        newsDbCoordinator.recordSuccess(active.role);
        return doc.exists ? (doc.data() as AiQueueJob) : null;
      } catch (err) {
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const fallback = newsDbCoordinator.getActiveNewsDb();
          if (fallback && fallback.role !== active.role) {
            const doc = await fallback.db.collection(AI_QUEUE_COL).doc(id).get();
            return doc.exists ? (doc.data() as AiQueueJob) : null;
          }
        }
        throw err;
      }
    }
    return memoryQueue.get(id) ?? null;
  }

  async enqueueArticle(article: Article): Promise<boolean> {
    const existing = await this.getJob(article.id);
    if (existing) {
      if (existing.status === 'completed' || existing.status === 'failed') {
        return false;
      }
      if (
        existing.status === 'processing' &&
        existing.lockedAt &&
        Date.now() - new Date(existing.lockedAt).getTime() < STALE_LOCK_MS
      ) {
        return false;
      }
    }

    const now = new Date().toISOString();
    const job: AiQueueJob = {
      id: article.id,
      articleId: article.id,
      sourceId: article.sourceId,
      categorySlug: article.categorySlug,
      status: 'pending',
      attempts: existing?.attempts ?? 0,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await this.saveJob(job);
    return true;
  }

  private async runWithFailover<T>(
    op: (db: FirebaseFirestore.Firestore) => Promise<T>,
    memoryFallback: () => T | Promise<T>
  ): Promise<T> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (!active) return memoryFallback();

    try {
      const res = await op(active.db);
      newsDbCoordinator.recordSuccess(active.role);
      return res;
    } catch (err) {
      if (isEligibleFailoverError(err)) {
        newsDbCoordinator.tripCooldown(active.role, err);
        const fallback = newsDbCoordinator.getActiveNewsDb();
        if (fallback && fallback.role !== active.role) {
          const res = await op(fallback.db);
          newsDbCoordinator.recordSuccess(fallback.role);
          return res;
        }
      }
      throw err;
    }
  }

  async recoverStaleJobs(): Promise<number> {
    const cutoffIso = new Date(Date.now() - STALE_LOCK_MS).toISOString();
    let recovered = 0;

    const staleJobs = await this.runWithFailover(
      async (db) => {
        const snap = await db
          .collection(AI_QUEUE_COL)
          .where('status', '==', 'processing')
          .limit(50)
          .get();
        return snap.docs.map((d) => d.data() as AiQueueJob);
      },
      () => Array.from(memoryQueue.values()).filter((j) => j.status === 'processing')
    );

    for (const job of staleJobs) {
      if (!job.lockedAt || job.lockedAt < cutoffIso) {
        await this.saveJob({
          ...job,
          status: 'retry_scheduled',
          lockedAt: undefined,
          nextRetryAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastError: 'Recovered stale processing lock',
        });
        recovered++;
      }
    }

    if (recovered > 0) {
      logEvent('info', 'ai', `Recovered ${recovered} interrupted AI queue job(s).`);
    }
    return recovered;
  }

  private async getDueJobs(limit: number): Promise<AiQueueJob[]> {
    const nowIso = new Date().toISOString();
    const candidates = await this.runWithFailover(
      async (db) => {
        const [pendingSnap, retrySnap] = await Promise.all([
          db.collection(AI_QUEUE_COL).where('status', '==', 'pending').limit(limit).get(),
          db.collection(AI_QUEUE_COL).where('status', '==', 'retry_scheduled').limit(limit).get(),
        ]);
        return [
          ...pendingSnap.docs.map((d) => d.data() as AiQueueJob),
          ...retrySnap.docs.map((d) => d.data() as AiQueueJob),
        ];
      },
      () =>
        Array.from(memoryQueue.values()).filter(
          (j) => j.status === 'pending' || j.status === 'retry_scheduled'
        )
    );

    const due = candidates
      .filter((j) => j.status === 'pending' || !j.nextRetryAt || j.nextRetryAt <= nowIso)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    // Round-robin by categorySlug so no category stays empty
    const buckets = new Map<string, AiQueueJob[]>();
    for (const job of due) {
      const list = buckets.get(job.categorySlug) ?? [];
      list.push(job);
      buckets.set(job.categorySlug, list);
    }

    const balanced: AiQueueJob[] = [];
    while (balanced.length < limit) {
      let progressed = false;
      for (const list of buckets.values()) {
        const next = list.shift();
        if (next) {
          balanced.push(next);
          progressed = true;
          if (balanced.length >= limit) break;
        }
      }
      if (!progressed) break;
    }

    return balanced;
  }

  private async respectRpmLimit(): Promise<void> {
    const minIntervalMs = Math.ceil(60_000 / Math.max(1, env.AI_RPM_LIMIT));
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < minIntervalMs) {
      await new Promise((r) => setTimeout(r, minIntervalMs - elapsed));
    }
    this.lastRequestAt = Date.now();
  }

  async processBatch(maxJobs = env.AI_QUEUE_BATCH_SIZE, deadlineMs = 180_000): Promise<AiQueueBatchResult> {
    const deadline = Date.now() + deadlineMs;
    const lockOwner = `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const result: AiQueueBatchResult = {
      recoveredStale: 0,
      picked: 0,
      completed: 0,
      published: 0,
      queuedForReview: 0,
      deferred: 0,
      retryScheduled: 0,
      failed: 0,
      skippedCircuitOpen: false,
      skippedLockActive: false,
    };

    const acquired = await articleRepository.acquireAutomationLock('process-ai', 240_000, lockOwner);
    if (!acquired) {
      result.skippedLockActive = true;
      logEvent('warn', 'ai', 'AI queue batch skipped because another worker lock is active.');
      return result;
    }

    try {
      result.recoveredStale = await this.recoverStaleJobs();

      if (geminiService.isCircuitOpen()) {
        result.skippedCircuitOpen = true;
        logEvent('warn', 'ai', 'AI queue batch skipped because Gemini circuit breaker is open.');
        return result;
      }

      const jobs = await this.getDueJobs(maxJobs);
      if (jobs.length === 0) return result;

      const sources = await articleRepository.listSources();
      const sourceById = new Map<string, NewsSource>(sources.map((s) => [s.id, s]));

      const concurrency = Math.max(1, Math.min(env.AI_QUEUE_CONCURRENCY, 5));
      for (let i = 0; i < jobs.length; i += concurrency) {
        if (Date.now() > deadline || geminiService.isCircuitOpen()) {
          if (geminiService.isCircuitOpen()) result.skippedCircuitOpen = true;
          break;
        }

        const slice = jobs.slice(i, i + concurrency);
        for (const job of slice) {
          if (Date.now() > deadline || geminiService.isCircuitOpen()) break;
          await this.respectRpmLimit();
          result.picked++;
          await this.processSingleJob(job, sourceById.get(job.sourceId), result);
        }
      }

      logEvent('info', 'ai', 'AI queue batch completed', { ...result });
      return result;
    } finally {
      await articleRepository.releaseAutomationLock('process-ai', lockOwner).catch(() => {});
    }
  }

  /**
   * Bounded admin test batch: processes at most `maxJobs` (1..3) eligible pending
   * jobs using the normal production worker, the automation lock, the Gemini
   * circuit breaker, and the authoritative dailyPublishCap (per-job reservation).
   * Stops before starting if the daily counter is unavailable (fail-closed).
   * Returns per-job outcomes and before/after daily counter snapshots.
   * Dead-letter (failed) jobs are never selected (getDueJobs excludes them).
   */
  async runBoundedTestBatch(
    maxJobs: number,
    deadlineMs = 120_000
  ): Promise<{
    perJob: { id: string; outcome: string }[];
    summary: AiQueueBatchResult;
    capBefore: { count: number; remaining: number; counterAvailable: boolean } | null;
    capAfter: { count: number; remaining: number; counterAvailable: boolean } | null;
    skippedLockActive: boolean;
    skippedCircuitOpen: boolean;
    stoppedReason?: string;
  }> {
    const capped = Math.max(1, Math.min(3, Math.floor(Number(maxJobs) || 1)));
    const deadline = Date.now() + deadlineMs;
    const lockOwner = `ai-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const capBefore = await dailyPublishCap.getMetricsSafe();
    if (!capBefore || !capBefore.counterAvailable) {
      return {
        perJob: [],
        summary: this.emptyResult(),
        capBefore: capBefore
          ? { count: capBefore.count, remaining: capBefore.remaining, counterAvailable: false }
          : null,
        capAfter: null,
        skippedLockActive: false,
        skippedCircuitOpen: false,
        stoppedReason: 'Daily publishing counter unavailable (fail-closed); not starting test batch.',
      };
    }

    const result = this.emptyResult();
    const acquired = await articleRepository.acquireAutomationLock('process-ai', 120_000, lockOwner);
    if (!acquired) {
      return {
        perJob: [],
        summary: result,
        capBefore: { count: capBefore.count, remaining: capBefore.remaining, counterAvailable: true },
        capAfter: null,
        skippedLockActive: true,
        skippedCircuitOpen: false,
        stoppedReason: 'Another AI worker lock is active; not starting test batch.',
      };
    }

    const perJob: { id: string; outcome: string }[] = [];
    try {
      result.recoveredStale = await this.recoverStaleJobs();

      if (geminiService.isCircuitOpen()) {
        result.skippedCircuitOpen = true;
        return {
          perJob,
          summary: result,
          capBefore: { count: capBefore.count, remaining: capBefore.remaining, counterAvailable: true },
          capAfter: null,
          skippedLockActive: false,
          skippedCircuitOpen: true,
          stoppedReason: 'Gemini circuit breaker is open; not starting test batch.',
        };
      }

      const jobs = await this.getDueJobs(capped);
      if (jobs.length === 0) {
        return {
          perJob,
          summary: result,
          capBefore: { count: capBefore.count, remaining: capBefore.remaining, counterAvailable: true },
          capAfter: { count: capBefore.count, remaining: capBefore.remaining, counterAvailable: true },
          skippedLockActive: false,
          skippedCircuitOpen: false,
          stoppedReason: 'No eligible pending/retry jobs due; nothing processed.',
        };
      }

      const sources = await articleRepository.listSources();
      const sourceById = new Map<string, NewsSource>(sources.map((s) => [s.id, s]));

      const concurrency = Math.max(1, Math.min(env.AI_QUEUE_CONCURRENCY, 3, capped));
      for (let i = 0; i < jobs.length; i += concurrency) {
        if (Date.now() > deadline || geminiService.isCircuitOpen()) {
          if (geminiService.isCircuitOpen()) result.skippedCircuitOpen = true;
          break;
        }
        const slice = jobs.slice(i, i + concurrency);
        for (const job of slice) {
          if (Date.now() > deadline || geminiService.isCircuitOpen()) break;
          await this.respectRpmLimit();
          result.picked++;

          const before = { ...result };
          await this.processSingleJob(job, sourceById.get(job.sourceId), result);
          const delta = {
            completed: result.completed - before.completed,
            published: result.published - before.published,
            queuedForReview: result.queuedForReview - before.queuedForReview,
            deferred: result.deferred - before.deferred,
            retryScheduled: result.retryScheduled - before.retryScheduled,
            failed: result.failed - before.failed,
          };
          const outcome =
            delta.published > 0
              ? 'published'
              : delta.queuedForReview > 0
                ? 'queued_for_review'
                : delta.retryScheduled > 0
                  ? 'retry_scheduled'
                  : delta.failed > 0
                    ? 'failed'
                    : delta.deferred > 0
                      ? 'deferred'
                      : delta.completed > 0
                        ? 'completed'
                        : 'no_change';
          perJob.push({ id: job.id, outcome });
        }
      }

      const capAfter = await dailyPublishCap.getMetricsSafe();
      logEvent('info', 'ai', 'Bounded admin test batch completed.', { perJob: perJob.length, ...result });
      return {
        perJob,
        summary: result,
        capBefore: { count: capBefore.count, remaining: capBefore.remaining, counterAvailable: true },
        capAfter: capAfter
          ? { count: capAfter.count, remaining: capAfter.remaining, counterAvailable: capAfter.counterAvailable }
          : null,
        skippedLockActive: false,
        skippedCircuitOpen: false,
      };
    } finally {
      await articleRepository.releaseAutomationLock('process-ai', lockOwner).catch(() => {});
    }
  }

  private emptyResult(): AiQueueBatchResult {
    return {
      recoveredStale: 0,
      picked: 0,
      completed: 0,
      published: 0,
      queuedForReview: 0,
      deferred: 0,
      retryScheduled: 0,
      failed: 0,
      skippedCircuitOpen: false,
      skippedLockActive: false,
    };
  }

  private async processSingleJob(
    job: AiQueueJob,
    source: NewsSource | undefined,
    result: AiQueueBatchResult
  ): Promise<void> {
    const now = new Date().toISOString();
    const attempts = job.attempts + 1;

    await this.saveJob({
      ...job,
      status: 'processing',
      attempts,
      lockedAt: now,
      updatedAt: now,
    });

    const article = await articleRepository.getById(job.articleId);
    if (!article || article.status === 'rejected') {
      await this.saveJob({
        ...job,
        status: 'completed',
        attempts,
        lockedAt: undefined,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      result.completed++;
      return;
    }

    // Already processed by AI previously — avoid duplicate AI calls
    if (article.aiMetadata?.modelUsed && article.aiMetadata.modelUsed !== 'pending-ai') {
      await this.saveJob({
        ...job,
        status: 'completed',
        attempts,
        lockedAt: undefined,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      result.completed++;
      return;
    }

    const ai = await geminiService.processArticle({
      title: article.originalTitle,
      description: article.originalDescription ?? '',
      sourceName: article.sourceName,
      defaultCategorySlug: article.categorySlug,
      sourceCredibilityScore: source?.credibilityScore ?? 0.85,
    });
    if (!ai.aiAvailable) {
      // Dead-letter only genuine permanent auth/permission errors. Transient-looking
      // failures (quota, billing, rate limit, 5xx, timeouts, model-unavailable)
      // must be retried, not discarded, so an outage does not permanently lose
      // queued articles.
      const shouldDeadLetter = shouldDeadLetterFailure(ai.permanentError, ai.errorMessage);
      if (shouldDeadLetter) {
        await this.saveJob({
          ...job,
          status: 'failed',
          attempts,
          lockedAt: undefined,
          lastError: ai.errorMessage || 'Permanent AI failure or max retries exceeded',
          updatedAt: new Date().toISOString(),
        });
        result.failed++;
      } else {
        const delayMs = Math.min(30 * 60 * 1000, Math.pow(2, attempts) * 60_000) + Math.floor(Math.random() * 15_000);
        await this.saveJob({
          ...job,
          status: 'retry_scheduled',
          attempts,
          lockedAt: undefined,
          nextRetryAt: new Date(Date.now() + delayMs).toISOString(),
          lastError: ai.errorMessage || 'Temporary AI error',
          updatedAt: new Date().toISOString(),
        });
        result.retryScheduled++;
      }
      return;
    }

    // Quality validation before publishing
    const validSummary = ai.aiSummary.trim().length >= 80;
    const isTrustedSource = Boolean(source?.trustedForAutoPublish);
    const eligibleForAutoPublish =
      isTrustedSource &&
      validSummary &&
      !ai.requiresHumanReview &&
      ai.confidenceScore >= env.AUTO_PUBLISH_MIN_CONFIDENCE;

    const aiMetadata: Partial<Article>['aiMetadata'] = {
      confidenceScore: ai.confidenceScore,
      credibilityTier: ai.credibilityTier,
      requiresHumanReview: ai.requiresHumanReview || !validSummary,
      reviewReason: !validSummary ? 'AI summary too short for auto-publish' : ai.reviewReason,
      processedAt: new Date().toISOString(),
      modelUsed: ai.modelUsed,
    };

    const contentPatch: Partial<Article> = {
      originalLanguage: ai.originalLanguage,
      aiSummary: ai.aiSummary,
      highlights: ai.highlights,
      importantFacts: ai.importantFacts,
      keywords: ai.keywords,
      entities: ai.entities,
      categorySlug: ai.categorySlug,
      categoryName: ai.categoryName,
      aiMetadata,
    };

    // Already published by a previous attempt: do not consume a new slot.
    if (article.status === 'published') {
      await articleRepository.updateArticle(article.id, contentPatch);
      await this.saveJob({
        ...job,
        status: 'completed',
        attempts,
        lockedAt: undefined,
        lastError: undefined,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      result.completed++;
      return;
    }

    // Not eligible for auto-publish: no slot consumed; route to review.
    if (!eligibleForAutoPublish) {
      await articleRepository.updateArticle(article.id, { ...contentPatch, status: 'pending_review' });
      await this.saveJob({
        ...job,
        status: 'completed',
        attempts,
        lockedAt: undefined,
        lastError: undefined,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      result.completed++;
      result.queuedForReview++;
      return;
    }

    // Eligible: atomically reserve a daily publishing slot and publish.
    const capResult = await dailyPublishCap.tryReserveAndPublish(article.id, contentPatch);

    if (capResult.outcome === 'granted') {
      await this.saveJob({
        ...job,
        status: 'completed',
        attempts,
        lockedAt: undefined,
        lastError: undefined,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      result.completed++;
      result.published++;
      return;
    }

    // Fail closed or cap reached: do NOT publish, keep article for review/next day.
    const deferToNextUtcDay =
      new Date(new Date().toISOString().slice(0, 10) + 'T23:59:59.999Z').getTime() + 60_000;
    const nextRetryAt =
      capResult.reason === 'cap_reached'
        ? new Date(deferToNextUtcDay).toISOString()
        : new Date(Date.now() + 2 * 60_000).toISOString();

    await articleRepository.updateArticle(article.id, {
      ...contentPatch,
      status: 'pending_review',
    });

    await this.saveJob({
      ...job,
      status: 'retry_scheduled',
      attempts,
      lockedAt: undefined,
      lastError:
        capResult.reason === 'cap_reached'
          ? `Daily publish cap reached (${capResult.count}/${capResult.cap}); deferred to next UTC day.`
          : 'Daily publish counter unavailable; deferring for recovery.',
      nextRetryAt,
      updatedAt: new Date().toISOString(),
    });
    result.deferred++;
  }

  async getQueueStats(): Promise<{
    pending: number;
    processing: number;
    completed: number;
    failed: number;
    retryScheduled: number;
  }> {
    const now = Date.now();
    if (this.statsCache && this.statsCache.expiresAt > now) {
      return this.statsCache.value;
    }

    const counts = await this.runWithFailover(
      async (db) => {
        const col = db.collection(AI_QUEUE_COL);
        const statuses: AiQueueStatus[] = [
          'pending',
          'processing',
          'completed',
          'failed',
          'retry_scheduled',
        ];
        const aggs = await Promise.all(
          statuses.map((st) => col.where('status', '==', st).count().get())
        );
        const map: Record<AiQueueStatus, number> = {
          pending: 0,
          processing: 0,
          completed: 0,
          failed: 0,
          retry_scheduled: 0,
        };
        statuses.forEach((st, idx) => {
          map[st] = aggs[idx].data().count;
        });
        return map;
      },
      () => {
        const map: Record<AiQueueStatus, number> = {
          pending: 0,
          processing: 0,
          completed: 0,
          failed: 0,
          retry_scheduled: 0,
        };
        for (const job of memoryQueue.values()) {
          map[job.status]++;
        }
        return map;
      }
    );

    const value = {
      pending: counts.pending,
      processing: counts.processing,
      completed: counts.completed,
      failed: counts.failed,
      retryScheduled: counts.retry_scheduled,
    };
    this.statsCache = { expiresAt: now + 30_000, value };
    return value;
  }

  static sanitizeErrorMessage(message: string | undefined, maxLength = 300): string {
    if (!message) return 'Unknown error';
    // Redact long token-like strings (keys/tokens) and cap length.
    const redacted = message
      .replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]')
      .replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]')
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    return redacted.length > maxLength
      ? `${redacted.slice(0, maxLength)}…`
      : redacted;
  }

  async getFailedJobs(
    page = 1,
    pageSize = 20
  ): Promise<{ jobs: unknown[]; total: number; page: number; pageSize: number }> {
    const safePage = Math.max(1, page);
    const safeSize = Math.min(50, Math.max(1, pageSize));
      return this.runWithFailover(
        async (db) => {
          const col = db.collection(AI_QUEUE_COL);
          const snap = await col.where('status', '==', 'failed').limit(200).get();
          const total = snap.size;
          const sorted = snap.docs
            .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
            .sort((a, b) => {
              const ta = String(a.data.updatedAt ?? a.data.createdAt ?? '');
              const tb = String(b.data.updatedAt ?? b.data.createdAt ?? '');
              return tb.localeCompare(ta);
            });
          const start = (safePage - 1) * safeSize;
          const pageDocs = sorted.slice(start, start + safeSize);
          return {
            jobs: pageDocs.map(({ id, data }) => ({
              id,
              status: data.status,
              attempts: data.attempts,
              createdAt: data.createdAt,
              updatedAt: data.updatedAt,
              lastError: AiQueueService.sanitizeErrorMessage(
                data.lastError as string | undefined
              ),
            })),
            total,
            page: safePage,
            pageSize: safeSize,
          };
        },
        () => ({ jobs: [], total: 0, page: safePage, pageSize: safeSize })
      );
  }
}

export const aiQueueService = new AiQueueService();
