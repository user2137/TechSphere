import { Article, ArticleStatus } from '@techsphere/shared';
import { env } from '../config/env';
import { getSecondaryDb, isSecondaryFirebaseReady } from '../config/firebase';
import { logEvent } from '../utils/logger';
import {
  DbRole,
  isEligibleFailoverError,
  newsDbCoordinator,
  sanitizeFirestoreError,
} from './newsDbCoordinator';
import { replicationService } from './replicationService';

const SYSTEM_STATE_COL = 'system_state';
const DEFAULT_DAILY_CAP = 125;

export type PublishCapResult =
  | {
      outcome: 'granted';
      date: string;
      countAfter: number;
      alreadyCounted: boolean;
    }
  | {
      outcome: 'blocked';
      date: string;
      count: number;
      cap: number;
      reason: 'cap_reached' | 'counter_unavailable';
    };

export interface DailyCapMetrics {
  date: string;
  count: number;
  cap: number;
  remaining: number;
  counterAvailable: boolean;
  docExists: boolean;
  dbAvailable: boolean;
  publishingActiveRole: DbRole;
}

interface DailyCounterDoc {
  date: string;
  count: number;
  publishedIds: string[];
  reservations?: Record<string, string>;
  updatedAt?: string;
}

function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyCounter(date: string): DailyCounterDoc {
  return { date, count: 0, publishedIds: [], reservations: {} };
}

class DailyPublishCapService {
  private cap(): number {
    return env.DAILY_PUBLISH_CAP > 0 ? env.DAILY_PUBLISH_CAP : DEFAULT_DAILY_CAP;
  }

  private counterDocRef(db: FirebaseFirestore.Firestore, date: string) {
    return db.collection(SYSTEM_STATE_COL).doc('dailyPublish').collection('entries').doc(date);
  }

  private async getActiveDb() {
    return newsDbCoordinator.getActiveNewsDb();
  }

  async getMetrics(): Promise<DailyCapMetrics> {
    const date = todayUtcDate();
    const active = await this.getActiveDb();
    const cap = this.cap();
    let count = 0;
    let docExists = false;
    let dbAvailable = false;

    if (active) {
      try {
        const snap = await active.db
          .collection(SYSTEM_STATE_COL)
          .doc('dailyPublish')
          .collection('entries')
          .doc(date)
          .get();
        // A successful read means Firestore is reachable for this DB.
        dbAvailable = true;
        docExists = snap.exists;
        if (snap.exists) {
          const data = snap.data() as DailyCounterDoc;
          count = Number(data.count ?? 0);
        }
      } catch {
        dbAvailable = false;
      }
    }

    // counterAvailable is true when the active Firestore is reachable and the
    // counter doc can be read (whether or not it exists yet). It is false only
    // when there is no active DB or the read throws. Publication enforcement
    // (tryReserveAndPublish) remains fail-closed independently of this metric.
    return {
      date,
      count,
      cap,
      remaining: Math.max(0, cap - count),
      counterAvailable: dbAvailable,
      docExists,
      dbAvailable,
      publishingActiveRole: active?.role ?? 'primary',
    };
  }

  /**
   * Atomically (single Firestore transaction on the active DB) reserve a publishing
   * slot and mark the article as published. Idempotent per articleId per UTC day.
   *
   * Returns 'blocked' with reason when the cap is reached or the counter is
   * unavailable (fail closed). The caller must NOT publish in that case and must
   * defer the article to a safe retry/review state.
   */
  async tryReserveAndPublish(
    articleId: string,
    patch: Partial<Article>
  ): Promise<PublishCapResult> {
    const date = todayUtcDate();
    const cap = this.cap();
    const active = await this.getActiveDb();

    if (!active) {
      return { outcome: 'blocked', date, count: 0, cap, reason: 'counter_unavailable' };
    }

    const maxRetries = 2;
    let lastErr: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await active.db.runTransaction(async (tx) => {
          const counterRef = this.counterDocRef(active.db, date);
          const counterSnap = await tx.get(counterRef);
          const counter: DailyCounterDoc = counterSnap.exists
            ? (counterSnap.data() as DailyCounterDoc)
            : emptyCounter(date);

          // Reset counter if it is from a previous UTC day.
          if (counter.date !== date) {
            counter.date = date;
            counter.count = 0;
            counter.publishedIds = [];
            counter.reservations = {};
          }

          if (counter.publishedIds.includes(articleId)) {
            // Already counted today — do not increment again (idempotent).
            return { outcome: 'granted', date, countAfter: counter.count, alreadyCounted: true } as const;
          }

          if (counter.count >= cap) {
            return { outcome: 'blocked', date, count: counter.count, cap, reason: 'cap_reached' } as const;
          }

          // Reserve a slot.
          counter.count += 1;
          counter.publishedIds.push(articleId);
          counter.updatedAt = new Date().toISOString();
          tx.set(counterRef, counter, { merge: true });

          // Update the article within the same transaction so the slot and the
          // publication decision are atomic (single DB).
          const articleRef = active.db.collection('articles').doc(articleId);
          const articleSnap = await tx.get(articleRef);
          if (!articleSnap.exists) {
            // Slot reserved but article missing — roll back by decrementing.
            counter.count -= 1;
            counter.publishedIds = counter.publishedIds.filter((id) => id !== articleId);
            throw new Error('ARTICLE_MISSING');
          }
          const updated: Article = { ...(articleSnap.data() as Article), ...patch, status: 'published' as ArticleStatus };
          tx.set(articleRef, updated, { merge: true });

          return { outcome: 'granted', date, countAfter: counter.count, alreadyCounted: false } as const;
        });

        // Best-effort replication of the article + counter to the peer DB so failover
        // stays consistent. If the peer is unavailable, replication is retried via
        // the pending-delete/upsert queues.
        const writtenRole = active.role;
        const updatedArticle = await this.getByIdFallback(articleId);
        if (updatedArticle && writtenRole === 'primary') {
          await replicationService.replicateArticleState(updatedArticle, 'primary');
        }
        // Replicate counter doc to peer best-effort.
        if (writtenRole === 'primary' && isSecondaryFirebaseReady()) {
          const peer = getSecondaryDb();
          if (peer) {
            try {
              const peerSnap = await active.db
                .collection(SYSTEM_STATE_COL)
                .doc('dailyPublish')
                .collection('entries')
                .doc(date)
                .get();
              if (peerSnap.exists) {
                const counterData = peerSnap.data();
                if (counterData) {
                  await peer
                    .collection(SYSTEM_STATE_COL)
                    .doc('dailyPublish')
                    .collection('entries')
                    .doc(date)
                    .set(counterData, { merge: true });
                }
              }
            } catch {
              // Replication failure is non-fatal; reconciliation retries it.
            }
          }
        }

        return result;
      } catch (err) {
        lastErr = err;
        if (err instanceof Error && err.message === 'ARTICLE_MISSING') {
          logEvent('error', 'ai', 'Daily publish article missing; slot released.', {
            articleId,
            date,
            error: sanitizeFirestoreError(err),
          });
          return { outcome: 'blocked', date, count: 0, cap, reason: 'counter_unavailable' };
        }
        if (isEligibleFailoverError(err)) {
          newsDbCoordinator.tripCooldown(active.role, err);
          const msg = sanitizeFirestoreError(err);
          logEvent('warn', 'ai', 'Daily publish counter transaction failover error; retrying.', {
            articleId,
            date,
            attempt,
            error: msg,
          });
          if (attempt < maxRetries) {
            await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
            continue;
          }
          return { outcome: 'blocked', date, count: 0, cap, reason: 'counter_unavailable' };
        }
        // Non-retryable transaction failure -> fail closed (do not publish).
        logEvent('error', 'ai', 'Daily publish counter transaction failed; publication deferred.', {
          articleId,
          date,
          attempt,
          error: sanitizeFirestoreError(err),
          code: (err as { code?: unknown })?.code,
        });
        return { outcome: 'blocked', date, count: 0, cap, reason: 'counter_unavailable' };
      }
    }

    // Should not reach here, but handle gracefully.
    logEvent('error', 'ai', 'Daily publish counter transaction exhausted retries.', {
      articleId,
      date,
      error: sanitizeFirestoreError(lastErr),
      code: (lastErr as { code?: unknown })?.code,
    });
    return { outcome: 'blocked', date, count: 0, cap, reason: 'counter_unavailable' };
  }

  private async getByIdFallback(articleId: string): Promise<Article | null> {
    const active = await this.getActiveDb();
    if (active) {
      try {
        const snap = await active.db.collection('articles').doc(articleId).get();
        if (snap.exists) return snap.data() as Article;
      } catch {
        // ignore
      }
    }
    return null;
  }

  /**
   * Release a reserved slot when the publication write ultimately failed so the
   * daily capacity is not permanently wasted. Idempotent per articleId.
   */
  async releaseSlot(articleId: string): Promise<void> {
    const date = todayUtcDate();
    const active = await this.getActiveDb();
    if (!active) return;
    try {
      await active.db.runTransaction(async (tx) => {
        const counterRef = this.counterDocRef(active.db, date);
        const counterSnap = await tx.get(counterRef);
        if (!counterSnap.exists) return;
        const counter = counterSnap.data() as DailyCounterDoc;
        if (counter.date !== date) return;
        if (!counter.publishedIds.includes(articleId)) return; // already released/idempotent
        counter.count = Math.max(0, counter.count - 1);
        counter.publishedIds = counter.publishedIds.filter((id) => id !== articleId);
        counter.updatedAt = new Date().toISOString();
        tx.set(counterRef, counter, { merge: true });
      });
    } catch {
      logEvent('warn', 'ai', 'Failed to release daily publish slot; reconciliation will retry.', { articleId });
    }
  }

  async getMetricsSafe(): Promise<DailyCapMetrics | null> {
    try {
      return await this.getMetrics();
    } catch {
      return null;
    }
  }
}

export const dailyPublishCap = new DailyPublishCapService();
export { todayUtcDate };
