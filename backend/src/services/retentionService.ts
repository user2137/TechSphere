import { env } from '../config/env';
import { getDb, getSecondaryDb } from '../config/firebase';
import { logEvent } from '../utils/logger';
import {
  isEligibleFailoverError,
  newsDbCoordinator,
  sanitizeFirestoreError,
} from './newsDbCoordinator';
import { replicationService } from './replicationService';

const ARTICLES_COL = 'articles';
const SYSTEM_STATE_COL = 'system_state';
const RETENTION_STATE_DOC = 'retention';

const DEFAULT_PAGE_SIZE = 100;

export interface RetentionStats {
  retentionDays: number;
  lastCleanupAt?: string;
  nextScheduledCleanup?: string;
  expiredDetected: number;
  deletedPrimary: number;
  deletedSecondary: number;
  pendingRetries: number;
  lastError?: string;
  dryRun: boolean;
}

interface CleanupResult {
  expiredDetected: number;
  deletedPrimary: number;
  deletedSecondary: number;
  pendingRetries: number;
  lastError?: string;
  dryRun: boolean;
}

class RetentionService {
  private cleanupLockOwner = `retention-${process.pid ?? 0}`;

  private nowUtc(): number {
    return Date.now();
  }

  private expiryCutoffMs(retentionDays: number): number {
    return this.nowUtc() - retentionDays * 24 * 60 * 60 * 1000;
  }

  isArticleExpired(article: { publishedAt?: string; status?: string }, retentionDays: number): boolean {
    if (article.status !== 'published') return false;
    if (!article.publishedAt) return false;
    const ts = new Date(article.publishedAt).getTime();
    if (!Number.isFinite(ts)) return false;
    return ts <= this.expiryCutoffMs(retentionDays);
  }

  /**
   * Returns true if the article should be removed from feeds after expiry.
   * Missing or invalid publishedAt => not auto-deleted (report for review).
   */
  shouldExpire(article: { publishedAt?: string; status?: string }, retentionDays: number): 'expire' | 'keep' | 'review' {
    if (article.status !== 'published') return 'keep';
    if (!article.publishedAt) return 'review';
    const ts = new Date(article.publishedAt).getTime();
    if (!Number.isFinite(ts)) return 'review';
    return ts <= this.expiryCutoffMs(retentionDays) ? 'expire' : 'keep';
  }

  async findExpiredArticles(
    db: FirebaseFirestore.Firestore,
    retentionDays: number,
    limit: number
  ): Promise<{ id: string; publishedAt: string; slug: string }[]> {
    const cutoff = new Date(this.expiryCutoffMs(retentionDays)).toISOString();
    const snap = await db
      .collection(ARTICLES_COL)
      .where('status', '==', 'published')
      .where('publishedAt', '<=', cutoff)
      .orderBy('publishedAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => {
      const data = d.data() as { publishedAt?: string; slug?: string };
      return { id: d.id, publishedAt: data.publishedAt ?? '', slug: data.slug ?? '' };
    });
  }

  async runCleanup(
    retentionDays: number = env.RETENTION_DAYS,
    dryRun: boolean = false,
    batchSize: number = DEFAULT_PAGE_SIZE
  ): Promise<CleanupResult> {
    const result: CleanupResult = {
      expiredDetected: 0,
      deletedPrimary: 0,
      deletedSecondary: 0,
      pendingRetries: 0,
      dryRun,
    };

    const primary = getDb();
    const secondary = getSecondaryDb();
    const secondaryEnabled = Boolean(env.ENABLE_SECONDARY_REPLICATION && secondary);

    if (!primary) {
      result.lastError = 'Primary Firestore not configured';
      logEvent('error', 'retention', 'Primary Firestore not configured for cleanup.');
      return result;
    }

    // Acquire lock to prevent concurrent cleanups.
    const acquired = await newsDbCoordinator.getActiveNewsDb()
      ? await this.tryAcquireLock(primary)
      : false;
    if (!acquired) {
      result.lastError = 'Cleanup already running';
      logEvent('warn', 'retention', 'Cleanup already running; skipping.');
      return result;
    }

    try {
      const expired = await this.findExpiredArticles(primary, retentionDays, batchSize);
      result.expiredDetected = expired.length;

      if (dryRun || expired.length === 0) {
        await this.recordCleanupState(result);
        return result;
      }

      // Delete in bounded write batches from Primary.
      const BATCH = 500;
      for (let i = 0; i < expired.length; i += BATCH) {
        const chunk = expired.slice(i, i + BATCH);
        const batch = primary.batch();
        for (const item of chunk) {
          batch.delete(primary.collection(ARTICLES_COL).doc(item.id));
        }
        try {
          await batch.commit();
          result.deletedPrimary += chunk.length;
          logEvent('info', 'retention', `Deleted ${chunk.length} expired articles from Primary.`);
        } catch (err) {
          if (isEligibleFailoverError(err)) {
            newsDbCoordinator.tripCooldown('primary', err);
            result.lastError = sanitizeFirestoreError(err);
            break;
          }
          throw err;
        }
      }

      // Delete from Secondary (direct + pending-delete queue for retry on failure).
      if (secondaryEnabled) {
        for (const item of expired.slice(0, result.deletedPrimary)) {
          const ok = await replicationService.deleteFromSecondary(item.id);
          if (ok) result.deletedSecondary++;
          else result.pendingRetries++;
        }
      } else {
        result.deletedSecondary = result.deletedPrimary; // no secondary to sync
      }

      await this.recordCleanupState(result);
      logEvent('info', 'retention', 'Cleanup complete.', {
        expiredDetected: result.expiredDetected,
        deletedPrimary: result.deletedPrimary,
        deletedSecondary: result.deletedSecondary,
        pendingRetries: result.pendingRetries,
        dryRun: result.dryRun,
      });
    } finally {
      await this.releaseLock(primary);
    }

    return result;
  }

  private async tryAcquireLock(_db: FirebaseFirestore.Firestore): Promise<boolean> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (!active) return false;
    const ref = active.db.collection(SYSTEM_STATE_COL).doc(`lock_${RETENTION_STATE_DOC}`);
    const now = Date.now();
    const expiresAt = now + 10 * 60 * 1000; // 10 min lock TTL
    try {
      return active.db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          const data = snap.data() as { ownerId?: string; expiresAt?: number } | undefined;
          if (data?.expiresAt && data.expiresAt > now && data.ownerId !== this.cleanupLockOwner) {
            return false;
          }
        }
        tx.set(ref, { ownerId: this.cleanupLockOwner, expiresAt, acquiredAt: new Date(now).toISOString() });
        return true;
      });
    } catch {
      return false;
    }
  }

  private async releaseLock(_db: FirebaseFirestore.Firestore): Promise<void> {
    const active = newsDbCoordinator.getActiveNewsDb();
    if (!active) return;
    const ref = active.db.collection(SYSTEM_STATE_COL).doc(`lock_${RETENTION_STATE_DOC}`);
    try {
      await active.db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists && (snap.data() as { ownerId?: string }).ownerId === this.cleanupLockOwner) {
          tx.delete(ref);
        }
      });
    } catch {
      // Ignore release failures; lock TTL expires automatically.
    }
  }

  private async recordCleanupState(result: CleanupResult): Promise<void> {
    const now = new Date().toISOString();
    const state = {
      lastCleanupAt: now,
      nextScheduledCleanup: this.nextScheduledCleanupIso(),
      expiredDetected: result.expiredDetected,
      deletedPrimary: result.deletedPrimary,
      deletedSecondary: result.deletedSecondary,
      pendingRetries: result.pendingRetries,
      lastError: result.lastError,
      dryRun: result.dryRun,
    };
    const targets: FirebaseFirestore.Firestore[] = [];
    const primary = getDb();
    const secondary = getSecondaryDb();
    if (primary && !newsDbCoordinator.isPrimaryInCooldown()) targets.push(primary);
    if (secondary && env.ENABLE_SECONDARY_REPLICATION && !newsDbCoordinator.isSecondaryInCooldown()) {
      targets.push(secondary);
    }
    await Promise.all(
      targets.map((db) =>
        db.collection(SYSTEM_STATE_COL).doc(RETENTION_STATE_DOC).set(state, { merge: true }).catch(() => {})
      )
    );
  }

  private nextScheduledCleanupIso(): string {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
    return next.toISOString();
  }

  async getRetentionState(): Promise<RetentionStats> {
    const active = newsDbCoordinator.getActiveNewsDb();
    let state: Partial<RetentionStats> = {};
    if (active) {
      try {
        const doc = await active.db.collection(SYSTEM_STATE_COL).doc(RETENTION_STATE_DOC).get();
        if (doc.exists) state = doc.data() as Partial<RetentionStats>;
      } catch {
        // ignore
      }
    }
    return {
      retentionDays: env.RETENTION_DAYS,
      lastCleanupAt: state.lastCleanupAt,
      nextScheduledCleanup: state.nextScheduledCleanup ?? this.nextScheduledCleanupIso(),
      expiredDetected: state.expiredDetected ?? 0,
      deletedPrimary: state.deletedPrimary ?? 0,
      deletedSecondary: state.deletedSecondary ?? 0,
      pendingRetries: state.pendingRetries ?? 0,
      lastError: state.lastError,
      dryRun: state.dryRun ?? false,
    };
  }
}

export const retentionService = new RetentionService();
