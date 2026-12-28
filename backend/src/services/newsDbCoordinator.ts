import type admin from 'firebase-admin';
import { env } from '../config/env';
import {
  getDb,
  getSecondaryDb,
  isFirebaseReady,
  isSecondaryFirebaseReady,
} from '../config/firebase';
import { logEvent } from '../utils/logger';

export type DbRole = 'primary' | 'secondary';
export type OperatingMode =
  | 'normal'
  | 'secondary_failover'
  | 'primary_recovery'
  | 'degraded';

const PRIMARY_COOLDOWN_MS = 5 * 60 * 1000;
const SECONDARY_COOLDOWN_MS = 5 * 60 * 1000;
const RECOVERY_REQUIRED_PROBES = 2;

export function isEligibleFailoverError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    const msg = String(err).toLowerCase();
    return (
      msg.includes('resource_exhausted') ||
      msg.includes('quota') ||
      msg.includes('unavailable') ||
      msg.includes('deadline_exceeded')
    );
  }
  const code = (err as { code?: unknown }).code;
  // Firestore Admin SDK error codes:
  // HTTP status: 429=TOO_MANY_REQUESTS, 500=INTERNAL, 502=BAD_GATEWAY, 503=SERVICE_UNAVAILABLE, 504=GATEWAY_TIMEOUT
  // gRPC numeric: 4=DEADLINE_EXCEEDED, 8=RESOURCE_EXHAUSTED, 13=INTERNAL, 14=UNAVAILABLE
  // Firestore string codes: 'aborted', 'failed-precondition', 'unavailable', 'internal', 'resource-exhausted'
  if (
    code === 4 ||
    code === 8 ||
    code === 13 ||
    code === 14 ||
    code === 429 ||
    code === 500 ||
    code === 502 ||
    code === 503 ||
    code === 504
  ) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('unavailable') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('aborted') ||
    msg.includes('failed-precondition') ||
    msg.includes('service unavailable') ||
    msg.includes('internal error')
  );
}

export function sanitizeFirestoreError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.toLowerCase().includes('resource_exhausted') || msg.toLowerCase().includes('quota')) {
    return 'Firestore quota exceeded';
  }
  if (msg.toLowerCase().includes('permission_denied')) {
    return 'Firestore permission denied';
  }
  return msg.split('\n')[0].slice(0, 160);
}

class NewsDbCoordinator {
  private primaryCooldownUntil = 0;
  private secondaryCooldownUntil = 0;
  private primaryConsecutiveHealthyProbes = RECOVERY_REQUIRED_PROBES;
  private primaryInRecovery = false;
  private primaryLastError: string | undefined;
  private secondaryLastError: string | undefined;

  resetForTests(): void {
    this.primaryCooldownUntil = 0;
    this.secondaryCooldownUntil = 0;
    this.primaryConsecutiveHealthyProbes = RECOVERY_REQUIRED_PROBES;
    this.primaryInRecovery = false;
    this.primaryLastError = undefined;
    this.secondaryLastError = undefined;
  }

  isPrimaryInCooldown(): boolean {
    if (this.primaryCooldownUntil === 0) return false;
    if (Date.now() >= this.primaryCooldownUntil) {
      this.primaryCooldownUntil = 0;
      this.primaryInRecovery = true;
      this.primaryConsecutiveHealthyProbes = 0;
      return false;
    }
    return true;
  }

  isSecondaryInCooldown(): boolean {
    if (this.secondaryCooldownUntil === 0) return false;
    if (Date.now() >= this.secondaryCooldownUntil) {
      this.secondaryCooldownUntil = 0;
      return false;
    }
    return true;
  }

  tripCooldown(role: DbRole, err: unknown): void {
    const msg = sanitizeFirestoreError(err);
    if (role === 'primary') {
      this.primaryCooldownUntil = Date.now() + PRIMARY_COOLDOWN_MS;
      this.primaryConsecutiveHealthyProbes = 0;
      this.primaryInRecovery = false;
      this.primaryLastError = msg;
      logEvent('warn', 'api', 'Primary Firestore circuit opened for 5m.', { error: msg });
    } else {
      this.secondaryCooldownUntil = Date.now() + SECONDARY_COOLDOWN_MS;
      this.secondaryLastError = msg;
      logEvent('warn', 'api', 'Secondary Firestore circuit opened for 5m.', { error: msg });
    }
  }

  recordSuccess(role: DbRole): void {
    if (role === 'primary') {
      this.primaryCooldownUntil = 0;
      this.primaryLastError = undefined;
      if (this.primaryInRecovery) {
        this.primaryConsecutiveHealthyProbes++;
        if (this.primaryConsecutiveHealthyProbes >= RECOVERY_REQUIRED_PROBES) {
          this.primaryInRecovery = false;
          logEvent('info', 'api', 'Primary Firestore passed hysteresis recovery checks; resuming normal mode.');
        }
      } else {
        this.primaryConsecutiveHealthyProbes = RECOVERY_REQUIRED_PROBES;
      }
    } else {
      this.secondaryCooldownUntil = 0;
      this.secondaryLastError = undefined;
    }
  }

  getDbByRole(role: DbRole): admin.firestore.Firestore | null {
    return role === 'primary' ? getDb() : getSecondaryDb();
  }

  isRoleAvailable(role: DbRole): boolean {
    const db = this.getDbByRole(role);
    if (!db) return false;
    if (role === 'primary') return !this.isPrimaryInCooldown();
    return Boolean(env.ENABLE_SECONDARY_FAILOVER && !this.isSecondaryInCooldown());
  }

  getActiveNewsDb(): { role: DbRole; db: admin.firestore.Firestore } | null {
    const primary = getDb();
    const secondary = getSecondaryDb();

    if (primary && !this.isPrimaryInCooldown()) {
      return { role: 'primary', db: primary };
    }

    if (env.ENABLE_SECONDARY_FAILOVER && secondary && !this.isSecondaryInCooldown()) {
      return { role: 'secondary', db: secondary };
    }

    // If neither is available (or failover is disabled), still return primary if present so callers get real error/fallback
    if (primary && !this.isPrimaryInCooldown()) {
      return { role: 'primary', db: primary };
    }

    return null;
  }

  getPeerNewsDb(activeRole: DbRole): { role: DbRole; db: admin.firestore.Firestore } | null {
    if (activeRole === 'primary') {
      const sec = getSecondaryDb();
      if (sec && env.ENABLE_SECONDARY_REPLICATION && !this.isSecondaryInCooldown()) {
        return { role: 'secondary', db: sec };
      }
      return null;
    }
    const pri = getDb();
    if (pri && !this.isPrimaryInCooldown()) {
      return { role: 'primary', db: pri };
    }
    return null;
  }

  getOperatingMode(): OperatingMode {
    const primaryPresent = Boolean(getDb()) || isFirebaseReady();
    const secondaryPresent = Boolean(getSecondaryDb()) || isSecondaryFirebaseReady();
    const primaryReady = Boolean(getDb()) && !this.isPrimaryInCooldown();
    const secondaryReady =
      Boolean(getSecondaryDb()) &&
      env.ENABLE_SECONDARY_FAILOVER &&
      !this.isSecondaryInCooldown();

    if (!primaryReady && !secondaryReady) {
      return primaryPresent || secondaryPresent ? 'degraded' : 'normal';
    }
    if (!primaryReady && secondaryReady) {
      return 'secondary_failover';
    }
    if (primaryReady && this.primaryInRecovery) {
      return 'primary_recovery';
    }
    return 'normal';
  }

  getCircuitStatus() {
    return {
      operatingMode: this.getOperatingMode(),
      activeNewsDatabase: this.getActiveNewsDb()?.role ?? 'none',
      primary: {
        circuitOpen: this.isPrimaryInCooldown(),
        cooldownUntil:
          this.primaryCooldownUntil > 0
            ? new Date(this.primaryCooldownUntil).toISOString()
            : undefined,
        inRecovery: this.primaryInRecovery,
        healthyProbes: this.primaryConsecutiveHealthyProbes,
        lastError: this.primaryLastError,
      },
      secondary: {
        circuitOpen: this.isSecondaryInCooldown(),
        cooldownUntil:
          this.secondaryCooldownUntil > 0
            ? new Date(this.secondaryCooldownUntil).toISOString()
            : undefined,
        lastError: this.secondaryLastError,
      },
    };
  }
}

export const newsDbCoordinator = new NewsDbCoordinator();
