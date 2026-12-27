import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { signAdminSessionToken, verifyAdminCredentials } from '../utils/adminAuth';
import { logEvent } from '../utils/logger';
import { AuthenticatedRequest, authenticateOptional } from '../middleware/auth';

const router = Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, skipSuccessfulRequests: true });

router.post('/admin-login', loginLimiter, (req, res) => {
  const schema = z.object({
    identifier: z.string().min(1),
    password: z.string().min(1),
    rememberMe: z.boolean().optional().default(false),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }

  const { identifier, password, rememberMe } = parsed.data;
  const valid = verifyAdminCredentials(identifier, password);

  if (!valid) {
    logEvent('warn', 'auth', 'Failed admin login attempt', { identifier });
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  const token = signAdminSessionToken(identifier.trim().toLowerCase(), rememberMe);
  logEvent('info', 'auth', 'Administrator authenticated successfully', { identifier });
  res.json({
    token,
    user: {
      uid: `admin:${identifier.trim().toLowerCase()}`,
      email: `${identifier.trim().toLowerCase()}@techsphere.local`,
      displayName: 'TechSphere Administrator',
      role: 'admin',
    },
  });
});

router.get('/me', authenticateOptional, (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ authenticated: false });
    return;
  }
  res.json({ authenticated: true, user: req.user });
});

router.get('/session', authenticateOptional, (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ authenticated: false });
    return;
  }
  res.json({ authenticated: true, user: req.user });
});

export default router;
