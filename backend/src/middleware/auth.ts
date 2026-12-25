import { Request, Response, NextFunction } from 'express';
import { getAuth, getDb } from '../config/firebase';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { verifyAdminSessionToken } from '../utils/adminAuth';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  role: 'user' | 'admin';
  displayName?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export async function authenticateOptional(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  const token = authHeader.slice(7).trim();

  // 1. Check signed backend Admin session token
  const adminPayload = verifyAdminSessionToken(token);
  if (adminPayload) {
    req.user = {
      uid: adminPayload.uid,
      email: adminPayload.email,
      role: 'admin',
      displayName: 'TechSphere Administrator',
    };
    next();
    return;
  }

  // 2. Check Firebase ID token
  const auth = getAuth();
  if (!auth) {
    next();
    return;
  }

  try {
    const decoded = await auth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    let role: 'user' | 'admin' = decoded.email_verified === true && env.adminEmailsList.includes(email) ? 'admin' : 'user';

    if (decoded.admin === true) {
      role = 'admin';
    } else {
      const db = getDb();
      if (db) {
        const userDoc = await db.collection('users').doc(decoded.uid).get();
        if (userDoc.exists && userDoc.data()?.role === 'admin') {
          role = 'admin';
        }
      }
    }

    req.user = {
      uid: decoded.uid,
      email,
      role,
      displayName: decoded.name,
    };
  } catch (err) {
    logEvent('warn', 'auth', 'Invalid authentication token presented', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  next();
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await authenticateOptional(req, res, () => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    next();
  });
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await authenticateOptional(req, res, () => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== 'admin') {
      logEvent('warn', 'auth', 'Unauthorized admin access attempt', {
        uid: req.user.uid,
        email: req.user.email,
      });
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}
