import { Article } from '@techsphere/shared';
import { env } from '../config/env';
import { getDb, getSecondaryDb, isSecondaryFirebaseReady } from '../config/firebase';
import { logEvent } from '../utils/logger';
import { DbRole, isEligibleFailoverError, newsDbCoordinator, sanitizeFirestoreError } from './newsDbCoordinator';

const ARTICLES_COL = 'articles';
const SYSTEM_STATE_COL = 'system_state';
const REPLICATION_DOC = 'replication';

export interface ReplicationState {
  pendingUpserts: string[];
  pendingDeletes: string[];
  pendingToPrimaryUpserts: string[];
  pendingToPrimaryDeletes: string[];
  lastSyncedAt?: string;
  lastBackfillAt?: string;
  lastError?: string;
  replicatedCount: number;
}

export interface BackfillResult {
  primaryCount: number;
  secondaryCount: number;
  copied: number;
  verified: boolean;
  missingIds: string[];
}

export interface ReconcileResult {
  upsertsAttempted: number;
  upsertsSucceeded: number;
  deletesAttempted: number;
  deletesSucceeded: number;
  toPrimaryUpsertsAttempted: number;
  toPrimaryUpsertsSucceeded: number;
  skippedStale: number;
  remainingPending: number;
}

export function getArticleVersionTimestamp(article?: Partial<Article> | null): number {
  if (!article) return 0;
  const raw =
    (article as { updatedAt?: string }).updatedAt ||
    article.aiMetadata?.processedAt ||
    article.publishedAt ||
    article.collectedAt;
  if (!raw) return 0;
  const ts = new Date(raw).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Prevents stale replication events (for example, an older `pending_review` record)
 * from overwriting or deleting a newer `published` article on the peer database.
 */
export function shouldApplyPeerUpdate(
  existing: Partial<Article> | null | undefined,
  incoming: Partial<Article>
): boolean {
  if (!existing) return true;
  const existingTs = getArticleVersionTimestamp(existing);
  const incomingTs = getArticleVersionTimestamp(incoming);
  if (incomingTs === 0 && existingTs > 0) return false;
  return incomingTs >= existingTs;
}

export function mergePeerArticle(
  existing: Partial<Article> | null | undefined,
  incoming: Article
): Article {
  if (!existing) return incoming;
  const merged: Article = { ...incoming };
  if (!merged.imageUrl && existing.imageUrl) {
    merged.imageUrl = existing.imageUrl;
    merged.imageSource = existing.imageSource;
    merged.imageAttribution = existing.imageAttribution;
  }
  merged.views = Math.max(Number(existing.views ?? 0), Number(incoming.views ?? 0));
  if ((!merged.aiSummary || merged.aiSummary.length < 40) && existing.aiSummary && existing.aiSummary.length >= 40) {
    merged.aiSummary = existing.aiSummary;
  }
  return merged;
}

const memoryReplicationState: ReplicationState = {
  pendingUpserts: [],
  pendingDeletes: [],
  pendingToPrimaryUpserts: [],
  pendingToPrimaryDeletes: [],
  replicatedCount: 0,
};

class ReplicationService {
  private countsCache: {
    expiresAt: number;
    value: { primary: number | null; secondary: number | null };
  } | null = null;

  resetForTests(): void {
    memoryReplicationState.pendingUpserts = [];
    memoryReplicationState.pendingDeletes = [];
    memoryReplicationState.pendingToPrimaryUpserts = [];
    memoryReplicationState.pendingToPrimaryDeletes = [];
    memoryReplicationState.lastSyncedAt = undefined;
    memoryReplicationState.lastBackfillAt = undefined;
    memoryReplicationState.lastError = undefined;
    memoryReplicationState.replicatedCount = 0;
    this.countsCache = null;
  }

  isReplicationEnabled(): boolean {
    return Boolean(env.ENABLE_SECONDARY_REPLICATION && getSecondaryDb());
  }

  private async loadState(): Promise<ReplicationState> {
    const primary = getDb();
    const secondary = getSecondaryDb();
    const candidates = [primary, secondary].filter(
      (d, idx, arr): d is NonNullable<typeof d> => Boolean(d) && arr.indexOf(d) === idx
    );

    const pendingUpserts = new Set<string>(memoryReplicationState.pendingUpserts);
    const pendingDeletes = new Set<string>(memoryReplicationState.pendingDeletes);
    const pendingToPrimaryUpserts = new Set<string>(memoryReplicationState.pendingToPrimaryUpserts);
    const pendingToPrimaryDeletes = new Set<string>(memoryReplicationState.pendingToPrimaryDeletes);
    let lastSyncedAt = memoryReplicationState.lastSyncedAt;
    let lastBackfillAt = memoryReplicationState.lastBackfillAt;
    let lastError = memoryReplicationState.lastError;
    let replicatedCount = memoryReplicationState.replicatedCount;

    for (const db of candidates) {
      try {
        const doc = await db.collection(SYSTEM_STATE_COL).doc(REPLICATION_DOC).get();
        if (doc.exists) {
          const data = doc.data() as Partial<ReplicationState>;
          for (const id of data.pendingUpserts ?? []) pendingUpserts.add(id);
          for (const id of data.pendingDeletes ?? []) pendingDeletes.add(id);
          for (const id of data.pendingToPrimaryUpserts ?? []) pendingToPrimaryUpserts.add(id);
          for (const id of data.pendingToPrimaryDeletes ?? []) pendingToPrimaryDeletes.add(id);
          if (data.lastSyncedAt && (!lastSyncedAt || data.lastSyncedAt > lastSyncedAt)) {
            lastSyncedAt = data.lastSyncedAt;
          }
          if (data.lastBackfillAt && (!lastBackfillAt || data.lastBackfillAt > lastBackfillAt)) {
            lastBackfillAt = data.lastBackfillAt;
          }
          if (data.lastError) lastError = data.lastError;
          replicatedCount = Math.max(replicatedCount, Number(data.replicatedCount ?? 0));
        }
      } catch {
        // Try next available DB
      }
    }

    return {
      pendingUpserts: Array.from(pendingUpserts),
      pendingDeletes: Array.from(pendingDeletes),
      pendingToPrimaryUpserts: Array.from(pendingToPrimaryUpserts),
      pendingToPrimaryDeletes: Array.from(pendingToPrimaryDeletes),
      lastSyncedAt,
      lastBackfillAt,
      lastError,
      replicatedCount,
    };
  }

  private async saveState(state: ReplicationState): Promise<void> {
    memoryReplicationState.pendingUpserts = [...state.pendingUpserts];
    memoryReplicationState.pendingDeletes = [...state.pendingDeletes];
    memoryReplicationState.pendingToPrimaryUpserts = [...state.pendingToPrimaryUpserts];
    memoryReplicationState.pendingToPrimaryDeletes = [...state.pendingToPrimaryDeletes];
    memoryReplicationState.lastSyncedAt = state.lastSyncedAt;
    memoryReplicationState.lastBackfillAt = state.lastBackfillAt;
    memoryReplicationState.lastError = state.lastError;
    memoryReplicationState.replicatedCount = state.replicatedCount;

    const targets: FirebaseFirestore.Firestore[] = [];
    const primary = getDb();
    const secondary = getSecondaryDb();
    if (primary && !newsDbCoordinator.isPrimaryInCooldown()) targets.push(primary);
    if (secondary && env.ENABLE_SECONDARY_REPLICATION && !newsDbCoordinator.isSecondaryInCooldown()) {
      targets.push(secondary);
    }

    await Promise.all(
      targets.map((db) =>
        db.collection(SYSTEM_STATE_COL).doc(REPLICATION_DOC).set(state, { merge: true }).catch(() => {})
      )
    );
  }

  private async recordPending(
    targetRole: DbRole,
    kind: 'upsert' | 'delete',
    articleId: string,
    error: string
  ): Promise<void> {
    const state = await this.loadState();
    if (targetRole === 'secondary') {
      const upserts = new Set(state.pendingUpserts);
      const deletes = new Set(state.pendingDeletes);
      if (kind === 'upsert') {
        deletes.delete(articleId);
        upserts.add(articleId);
      } else {
        upserts.delete(articleId);
        deletes.add(articleId);
      }
      await this.saveState({
        ...state,
        pendingUpserts: Array.from(upserts).slice(-500),
        pendingDeletes: Array.from(deletes).slice(-500),
        lastError: error,
      });
    } else {
      const upserts = new Set(state.pendingToPrimaryUpserts);
      const deletes = new Set(state.pendingToPrimaryDeletes);
      if (kind === 'upsert') {
        deletes.delete(articleId);
        upserts.add(articleId);
      } else {
        upserts.delete(articleId);
        deletes.add(articleId);
      }
      await this.saveState({
        ...state,
        pendingToPrimaryUpserts: Array.from(upserts).slice(-500),
        pendingToPrimaryDeletes: Array.from(deletes).slice(-500),
        lastError: error,
      });
    }
  }

  private async clearPending(targetRole: DbRole, articleId: string, incrementCount = 0): Promise<void> {
    const state = await this.loadState();
    const patch: Partial<ReplicationState> =
      targetRole === 'secondary'
        ? {
            pendingUpserts: state.pendingUpserts.filter((id) => id !== articleId),
            pendingDeletes: state.pendingDeletes.filter((id) => id !== articleId),
          }
        : {
            pendingToPrimaryUpserts: state.pendingToPrimaryUpserts.filter((id) => id !== articleId),
            pendingToPrimaryDeletes: state.pendingToPrimaryDeletes.filter((id) => id !== articleId),
          };

    await this.saveState({
      ...state,
      ...patch,
      lastSyncedAt: new Date().toISOString(),
      lastError: undefined,
      replicatedCount: state.replicatedCount + incrementCount,
    });
  }

  /**
   * Idempotent peer replication from `sourceRole` -> peer DB.
   * Only published articles are replicated; unpublished/rejected articles are deleted from peer.
   * When Secondary writes while Primary is in cooldown, queues `pendingToPrimaryUpserts`.
   */
  async replicateArticleState(article: Article, sourceRole: DbRole = 'primary'): Promise<boolean> {
    const targetRole: DbRole = sourceRole === 'primary' ? 'secondary' : 'primary';
    const targetDb = newsDbCoordinator.getDbByRole(targetRole);
    const allowed =
      targetRole === 'secondary'
        ? Boolean(env.ENABLE_SECONDARY_REPLICATION && targetDb)
        : Boolean(targetDb);

    if (!allowed || !targetDb) {
      if (targetRole === 'primary' && article.status === 'published') {
        await this.recordPending('primary', 'upsert', article.id, 'Primary Firestore unavailable');
      }
      return false;
    }

    if (
      (targetRole === 'primary' && newsDbCoordinator.isPrimaryInCooldown()) ||
      (targetRole === 'secondary' && newsDbCoordinator.isSecondaryInCooldown())
    ) {
      await this.recordPending(
        targetRole,
        article.status === 'published' ? 'upsert' : 'delete',
        article.id,
        `${targetRole} circuit open`
      );
      return false;
    }

    try {
      const targetRef = targetDb.collection(ARTICLES_COL).doc(article.id);
      const existingSnap = await targetRef.get();
      const existingData = existingSnap.exists ? (existingSnap.data() as Partial<Article>) : null;

      if (!shouldApplyPeerUpdate(existingData, article)) {
        logEvent('info', 'api', `Skipped stale peer replication to ${targetRole}`, {
          articleId: article.id,
          incomingStatus: article.status,
          existingStatus: existingData?.status,
        });
        await this.clearPending(targetRole, article.id, 0);
        newsDbCoordinator.recordSuccess(targetRole);
        return true;
      }

      if (article.status === 'published') {
        const merged = mergePeerArticle(existingData, article);
        await targetRef.set(merged, { merge: true });
        await this.clearPending(targetRole, article.id, 1);
      } else {
        await targetRef.delete();
        await this.clearPending(targetRole, article.id, 0);
      }
      newsDbCoordinator.recordSuccess(targetRole);
      this.countsCache = null;
      return true;
    } catch (err) {
      const msg = sanitizeFirestoreError(err);
      logEvent('warn', 'api', `Peer replication to ${targetRole} failed; queued for reconciliation.`, {
        articleId: article.id,
        status: article.status,
        error: msg,
      });
      await this.recordPending(
        targetRole,
        article.status === 'published' ? 'upsert' : 'delete',
        article.id,
        msg
      );
      return false;
    }
  }

  async deleteFromSecondary(articleId: string): Promise<boolean> {
    const secondary = getSecondaryDb();
    if (!env.ENABLE_SECONDARY_REPLICATION || !secondary) {
      return false;
    }

    try {
      await secondary.collection(ARTICLES_COL).doc(articleId).delete();
      await this.clearPending('secondary', articleId, 0);
      return true;
    } catch (err) {
      const msg = sanitizeFirestoreError(err);
      await this.recordPending('secondary', 'delete', articleId, msg);
      return false;
    }
  }

  async reconcilePendingReplication(maxBatch = 25): Promise<ReconcileResult> {
    const primary = getDb();
    const secondary = getSecondaryDb();
    const state = await this.loadState();

    const result: ReconcileResult = {
      upsertsAttempted: 0,
      upsertsSucceeded: 0,
      deletesAttempted: 0,
      deletesSucceeded: 0,
      toPrimaryUpsertsAttempted: 0,
      toPrimaryUpsertsSucceeded: 0,
      skippedStale: 0,
      remainingPending:
        state.pendingUpserts.length +
        state.pendingDeletes.length +
        state.pendingToPrimaryUpserts.length +
        state.pendingToPrimaryDeletes.length,
    };

    if (!primary || !secondary) {
      return result;
    }

    const remainingUpserts = new Set(state.pendingUpserts);
    const remainingDeletes = new Set(state.pendingDeletes);
    const remainingToPrimaryUpserts = new Set(state.pendingToPrimaryUpserts);
    const remainingToPrimaryDeletes = new Set(state.pendingToPrimaryDeletes);
    let lastError = state.lastError;

    // 1. Primary -> Secondary
    if (env.ENABLE_SECONDARY_REPLICATION && !newsDbCoordinator.isSecondaryInCooldown()) {
      for (const id of state.pendingUpserts.slice(0, maxBatch)) {
        result.upsertsAttempted++;
        try {
          const snap = await primary.collection(ARTICLES_COL).doc(id).get();
          const secRef = secondary.collection(ARTICLES_COL).doc(id);
          const secSnap = await secRef.get();
          const secExisting = secSnap.exists ? (secSnap.data() as Partial<Article>) : null;
          if (!snap.exists) {
            await secRef.delete();
          } else {
            const article = snap.data() as Article;
            if (!shouldApplyPeerUpdate(secExisting, article)) {
              result.skippedStale++;
            } else if (article.status === 'published') {
              await secRef.set(mergePeerArticle(secExisting, article), { merge: true });
            } else {
              await secRef.delete();
            }
          }
          remainingUpserts.delete(id);
          result.upsertsSucceeded++;
        } catch (err) {
          lastError = sanitizeFirestoreError(err);
          if (isEligibleFailoverError(err)) {
            newsDbCoordinator.tripCooldown('secondary', err);
            break;
          }
        }
      }

      for (const id of state.pendingDeletes.slice(0, maxBatch)) {
        result.deletesAttempted++;
        try {
          await secondary.collection(ARTICLES_COL).doc(id).delete();
          remainingDeletes.delete(id);
          result.deletesSucceeded++;
        } catch (err) {
          lastError = sanitizeFirestoreError(err);
          if (isEligibleFailoverError(err)) {
            newsDbCoordinator.tripCooldown('secondary', err);
            break;
          }
        }
      }
    }

    // 2. Secondary -> Primary (sync articles created while Primary was in quota cooldown)
    if (!newsDbCoordinator.isPrimaryInCooldown()) {
      for (const id of state.pendingToPrimaryUpserts.slice(0, maxBatch)) {
        result.toPrimaryUpsertsAttempted++;
        try {
          const snap = await secondary.collection(ARTICLES_COL).doc(id).get();
          if (snap.exists) {
            const article = snap.data() as Article;
            const priRef = primary.collection(ARTICLES_COL).doc(id);
            const priSnap = await priRef.get();
            const priExisting = priSnap.exists ? (priSnap.data() as Partial<Article>) : null;
            if (!shouldApplyPeerUpdate(priExisting, article)) {
              result.skippedStale++;
            } else if (article.status === 'published') {
              await priRef.set(mergePeerArticle(priExisting, article), { merge: true });
            }
          }
          remainingToPrimaryUpserts.delete(id);
          result.toPrimaryUpsertsSucceeded++;
          newsDbCoordinator.recordSuccess('primary');
        } catch (err) {
          lastError = sanitizeFirestoreError(err);
          if (isEligibleFailoverError(err)) {
            newsDbCoordinator.tripCooldown('primary', err);
            break;
          }
        }
      }

      for (const id of state.pendingToPrimaryDeletes.slice(0, maxBatch)) {
        try {
          await primary.collection(ARTICLES_COL).doc(id).delete();
          remainingToPrimaryDeletes.delete(id);
        } catch (err) {
          lastError = sanitizeFirestoreError(err);
          if (isEligibleFailoverError(err)) {
            newsDbCoordinator.tripCooldown('primary', err);
            break;
          }
        }
      }
    }

    const totalRemaining =
      remainingUpserts.size +
      remainingDeletes.size +
      remainingToPrimaryUpserts.size +
      remainingToPrimaryDeletes.size;

    const totalSucceeded =
      result.upsertsSucceeded + result.deletesSucceeded + result.toPrimaryUpsertsSucceeded;

    await this.saveState({
      ...state,
      pendingUpserts: Array.from(remainingUpserts),
      pendingDeletes: Array.from(remainingDeletes),
      pendingToPrimaryUpserts: Array.from(remainingToPrimaryUpserts),
      pendingToPrimaryDeletes: Array.from(remainingToPrimaryDeletes),
      lastSyncedAt: totalSucceeded > 0 ? new Date().toISOString() : state.lastSyncedAt,
      lastError: totalRemaining === 0 ? undefined : lastError,
      replicatedCount: state.replicatedCount + result.upsertsSucceeded + result.toPrimaryUpsertsSucceeded,
    });

    if (totalSucceeded > 0) this.countsCache = null;
    result.remainingPending = totalRemaining;
    return result;
  }

  /**
   * Cursor-paginated full backfill of ALL published articles from Primary -> Secondary,
   * followed by document count and ID verification.
   */
  async runFullBackfill(batchSize = 100): Promise<BackfillResult> {
    const primary = getDb();
    const secondary = getSecondaryDb();
    if (!primary || !secondary) {
      throw new Error('Both Primary and Secondary Firestore must be initialized for backfill.');
    }

    const primaryIds = new Set<string>();
    let copied = 0;
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;

    while (true) {
      let query = primary
        .collection(ARTICLES_COL)
        .where('status', '==', 'published')
        .orderBy('publishedAt', 'desc')
        .limit(batchSize);

      if (cursor) {
        query = query.startAfter(cursor);
      }

      const snap = await query.get();
      if (snap.empty) break;

      const writeBatch = secondary.batch();
      for (const doc of snap.docs) {
        const article = doc.data() as Article;
        primaryIds.add(doc.id);
        writeBatch.set(secondary.collection(ARTICLES_COL).doc(doc.id), article, { merge: true });
        copied++;
      }
      await writeBatch.commit();

      cursor = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < batchSize) break;
    }

    const secondarySnap = await secondary
      .collection(ARTICLES_COL)
      .where('status', '==', 'published')
      .select('id')
      .get();
    const secondaryIds = new Set(secondarySnap.docs.map((d) => d.id));
    const missingIds = Array.from(primaryIds).filter((id) => !secondaryIds.has(id));

    const now = new Date().toISOString();
    const state = await this.loadState();
    await this.saveState({
      ...state,
      pendingUpserts: missingIds,
      lastBackfillAt: now,
      lastSyncedAt: now,
      lastError: missingIds.length > 0 ? `${missingIds.length} missing IDs after backfill` : undefined,
      replicatedCount: state.replicatedCount + copied,
    });

    this.countsCache = null;
    logEvent('info', 'api', 'Completed full dual-Firebase published article backfill.', {
      primaryCount: primaryIds.size,
      secondaryCount: secondaryIds.size,
      copied,
      missingCount: missingIds.length,
    });

    return {
      primaryCount: primaryIds.size,
      secondaryCount: secondaryIds.size,
      copied,
      verified: missingIds.length === 0 && secondaryIds.size >= primaryIds.size,
      missingIds,
    };
  }

  async getArticleCounts(): Promise<{ primary: number | null; secondary: number | null }> {
    const now = Date.now();
    if (this.countsCache && this.countsCache.expiresAt > now) {
      return this.countsCache.value;
    }

    const primary = getDb();
    const secondary = getSecondaryDb();
    const [priCount, secCount] = await Promise.all([
      primary && !newsDbCoordinator.isPrimaryInCooldown()
        ? primary
            .collection(ARTICLES_COL)
            .where('status', '==', 'published')
            .count()
            .get()
            .then((s) => s.data().count)
            .catch(() => null)
        : Promise.resolve(null),
      secondary && !newsDbCoordinator.isSecondaryInCooldown()
        ? secondary
            .collection(ARTICLES_COL)
            .where('status', '==', 'published')
            .count()
            .get()
            .then((s) => s.data().count)
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    const value = { primary: priCount, secondary: secCount };
    this.countsCache = { expiresAt: now + 60_000, value };
    return value;
  }

  async getStatus() {
    const [state, articleCounts] = await Promise.all([this.loadState(), this.getArticleCounts()]);
    const backlog =
      state.pendingUpserts.length +
      state.pendingDeletes.length +
      state.pendingToPrimaryUpserts.length +
      state.pendingToPrimaryDeletes.length;

    const countDiff =
      articleCounts.primary !== null && articleCounts.secondary !== null
        ? articleCounts.primary - articleCounts.secondary
        : null;

    return {
      secondaryInitialized: isSecondaryFirebaseReady(),
      replicationEnabled: env.ENABLE_SECONDARY_REPLICATION,
      failoverEnabled: env.ENABLE_SECONDARY_FAILOVER,
      pendingUpserts: state.pendingUpserts.length,
      pendingDeletes: state.pendingDeletes.length,
      pendingToPrimaryUpserts: state.pendingToPrimaryUpserts.length,
      pendingToPrimaryDeletes: state.pendingToPrimaryDeletes.length,
      backlog,
      lastSyncedAt: state.lastSyncedAt,
      lastBackfillAt: state.lastBackfillAt,
      lastError: state.lastError,
      replicatedCount: state.replicatedCount,
      articleCounts,
      inSync: countDiff === null ? null : countDiff === 0 && backlog === 0,
      countDiff,
    };
  }
}

export const replicationService = new ReplicationService();
