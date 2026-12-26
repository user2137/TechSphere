import { Article } from '@techsphere/shared';
import { env } from '../config/env';
import { getDb, getSecondaryDb, isSecondaryFirebaseReady } from '../config/firebase';
import { logEvent } from '../utils/logger';

const ARTICLES_COL = 'articles';
const SYSTEM_STATE_COL = 'system_state';
const REPLICATION_DOC = 'replication';

export interface ReplicationState {
  pendingUpserts: string[];
  pendingDeletes: string[];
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
  remainingPending: number;
}

const memoryReplicationState: ReplicationState = {
  pendingUpserts: [],
  pendingDeletes: [],
  replicatedCount: 0,
};

function sanitizeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.split('\n')[0].slice(0, 160);
}

class ReplicationService {
  isReplicationEnabled(): boolean {
    return Boolean(env.ENABLE_SECONDARY_REPLICATION && getSecondaryDb());
  }

  private async loadState(): Promise<ReplicationState> {
    const db = getDb();
    if (db) {
      try {
        const doc = await db.collection(SYSTEM_STATE_COL).doc(REPLICATION_DOC).get();
        if (doc.exists) {
          const data = doc.data() as Partial<ReplicationState>;
          return {
            pendingUpserts: Array.isArray(data.pendingUpserts) ? data.pendingUpserts : [],
            pendingDeletes: Array.isArray(data.pendingDeletes) ? data.pendingDeletes : [],
            lastSyncedAt: data.lastSyncedAt,
            lastBackfillAt: data.lastBackfillAt,
            lastError: data.lastError,
            replicatedCount: Number(data.replicatedCount ?? 0),
          };
        }
      } catch {
        // Fallback to memory state if primary state read fails
      }
    }
    return {
      ...memoryReplicationState,
      pendingUpserts: [...memoryReplicationState.pendingUpserts],
      pendingDeletes: [...memoryReplicationState.pendingDeletes],
    };
  }

  private async saveState(state: ReplicationState): Promise<void> {
    memoryReplicationState.pendingUpserts = [...state.pendingUpserts];
    memoryReplicationState.pendingDeletes = [...state.pendingDeletes];
    memoryReplicationState.lastSyncedAt = state.lastSyncedAt;
    memoryReplicationState.lastBackfillAt = state.lastBackfillAt;
    memoryReplicationState.lastError = state.lastError;
    memoryReplicationState.replicatedCount = state.replicatedCount;

    const db = getDb();
    if (db) {
      try {
        await db.collection(SYSTEM_STATE_COL).doc(REPLICATION_DOC).set(state, { merge: true });
      } catch {
        // Never crash caller if state persistence fails
      }
    }
  }

  private async recordPending(kind: 'upsert' | 'delete', articleId: string, error: string): Promise<void> {
    const state = await this.loadState();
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
  }

  private async clearPending(articleId: string, incrementCount = 0): Promise<void> {
    const state = await this.loadState();
    const upserts = state.pendingUpserts.filter((id) => id !== articleId);
    const deletes = state.pendingDeletes.filter((id) => id !== articleId);

    await this.saveState({
      ...state,
      pendingUpserts: upserts,
      pendingDeletes: deletes,
      lastSyncedAt: new Date().toISOString(),
      lastError: undefined,
      replicatedCount: state.replicatedCount + incrementCount,
    });
  }

  /**
   * Unidirectional, idempotent replication (Primary -> Secondary) for published articles only.
   * Unpublished/rejected/draft articles are removed from Secondary so only published news is ever served.
   */
  async replicateArticleState(article: Article): Promise<boolean> {
    const secondary = getSecondaryDb();
    if (!env.ENABLE_SECONDARY_REPLICATION || !secondary) {
      return false;
    }

    try {
      if (article.status === 'published') {
        await secondary
          .collection(ARTICLES_COL)
          .doc(article.id)
          .set(article, { merge: true });
        await this.clearPending(article.id, 1);
      } else {
        await secondary.collection(ARTICLES_COL).doc(article.id).delete();
        await this.clearPending(article.id, 0);
      }
      return true;
    } catch (err) {
      const msg = sanitizeError(err);
      logEvent('warn', 'api', 'Secondary Firestore replication failed; queued for reconciliation.', {
        articleId: article.id,
        status: article.status,
        error: msg,
      });
      await this.recordPending(article.status === 'published' ? 'upsert' : 'delete', article.id, msg);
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
      await this.clearPending(articleId, 0);
      return true;
    } catch (err) {
      const msg = sanitizeError(err);
      await this.recordPending('delete', articleId, msg);
      return false;
    }
  }

  async reconcilePendingReplication(maxBatch = 25): Promise<ReconcileResult> {
    const secondary = getSecondaryDb();
    const primary = getDb();
    const state = await this.loadState();

    const result: ReconcileResult = {
      upsertsAttempted: 0,
      upsertsSucceeded: 0,
      deletesAttempted: 0,
      deletesSucceeded: 0,
      remainingPending: state.pendingUpserts.length + state.pendingDeletes.length,
    };

    if (!env.ENABLE_SECONDARY_REPLICATION || !secondary || !primary) {
      return result;
    }

    const upsertIds = state.pendingUpserts.slice(0, maxBatch);
    const deleteIds = state.pendingDeletes.slice(0, maxBatch);
    const remainingUpserts = new Set(state.pendingUpserts);
    const remainingDeletes = new Set(state.pendingDeletes);
    let lastError = state.lastError;

    for (const id of upsertIds) {
      result.upsertsAttempted++;
      try {
        const snap = await primary.collection(ARTICLES_COL).doc(id).get();
        if (!snap.exists) {
          await secondary.collection(ARTICLES_COL).doc(id).delete();
          remainingUpserts.delete(id);
          result.upsertsSucceeded++;
          continue;
        }
        const article = snap.data() as Article;
        if (article.status === 'published') {
          await secondary.collection(ARTICLES_COL).doc(id).set(article, { merge: true });
        } else {
          await secondary.collection(ARTICLES_COL).doc(id).delete();
        }
        remainingUpserts.delete(id);
        result.upsertsSucceeded++;
      } catch (err) {
        lastError = sanitizeError(err);
      }
    }

    for (const id of deleteIds) {
      result.deletesAttempted++;
      try {
        await secondary.collection(ARTICLES_COL).doc(id).delete();
        remainingDeletes.delete(id);
        result.deletesSucceeded++;
      } catch (err) {
        lastError = sanitizeError(err);
      }
    }

    const totalRemaining = remainingUpserts.size + remainingDeletes.size;
    await this.saveState({
      ...state,
      pendingUpserts: Array.from(remainingUpserts),
      pendingDeletes: Array.from(remainingDeletes),
      lastSyncedAt:
        result.upsertsSucceeded > 0 || result.deletesSucceeded > 0
          ? new Date().toISOString()
          : state.lastSyncedAt,
      lastError: totalRemaining === 0 ? undefined : lastError,
      replicatedCount: state.replicatedCount + result.upsertsSucceeded,
    });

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

    // Verify secondary counts and document IDs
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

  async getStatus() {
    const state = await this.loadState();
    return {
      secondaryInitialized: isSecondaryFirebaseReady(),
      replicationEnabled: env.ENABLE_SECONDARY_REPLICATION,
      failoverEnabled: env.ENABLE_SECONDARY_FAILOVER,
      pendingUpserts: state.pendingUpserts.length,
      pendingDeletes: state.pendingDeletes.length,
      lastSyncedAt: state.lastSyncedAt,
      lastBackfillAt: state.lastBackfillAt,
      lastError: state.lastError,
      replicatedCount: state.replicatedCount,
    };
  }
}

export const replicationService = new ReplicationService();
