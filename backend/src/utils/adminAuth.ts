import crypto from 'crypto';
import { env } from '../config/env';

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return env.ADMIN_SESSION_SECRET || EPHEMERAL_DEV_SECRET;
}

export function hashPassword(password: string, salt?: string): string {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return `${usedSalt}:${derived}`;
}

export function verifyPasswordHash(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// Local dev/test hashed credential (never active in production)
const DEV_ADMIN_USERNAME = 'admin';
const DEV_ADMIN_PASSWORD_HASH = hashPassword('admin123');

export function verifyAdminCredentials(identifier: string, password: string): boolean {
  const normalized = identifier.trim().toLowerCase();

  // Production / custom env credentials
  if (env.ADMIN_USERNAME && env.ADMIN_PASSWORD_HASH) {
    if (normalized !== env.ADMIN_USERNAME.trim().toLowerCase()) {
      return false;
    }
    return verifyPasswordHash(password, env.ADMIN_PASSWORD_HASH);
  }

  // Local development & test only
  if (env.NODE_ENV !== 'production') {
    if (normalized !== DEV_ADMIN_USERNAME) return false;
    return verifyPasswordHash(password, DEV_ADMIN_PASSWORD_HASH);
  }

  return false;
}

export interface AdminTokenPayload {
  uid: string;
  email: string;
  role: 'admin';
  exp: number;
}

export function signAdminSessionToken(username: string, rememberMe = false): string {
  const ttlMs = rememberMe ? 7 * 24 * 3600 * 1000 : 12 * 3600 * 1000;
  const payload: AdminTokenPayload = {
    uid: `admin:${username}`,
    email: `${username}@techsphere.local`,
    role: 'admin',
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `ts_admin.${encoded}.${sig}`;
}

export function verifyAdminSessionToken(token: string): AdminTokenPayload | null {
  if (!token.startsWith('ts_admin.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [, encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as AdminTokenPayload;
    if (payload.role !== 'admin' || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
