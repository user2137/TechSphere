import { Router } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { articleRepository } from '../services/articleRepository';

const router = Router();

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = req.user!;
    let profile = await articleRepository.getUserProfile(user.uid);
    if (!profile) {
      const now = new Date().toISOString();
      profile = await articleRepository.upsertUserProfile({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.email.split('@')[0] || 'Reader',
        role: user.role,
        preferredLanguage: 'en',
        preferredCategories: [],
        bookmarks: [],
        readingHistory: [],
        createdAt: now,
        updatedAt: now,
      });
    } else if (profile.role !== user.role) {
      // Sync stale Firestore profile role with the trusted allowlist-resolved role.
      // Never let a stale 'user' role override an allowlist-based admin role.
      profile = await articleRepository.upsertUserProfile({
        ...profile,
        role: user.role,
        updatedAt: new Date().toISOString(),
      });
    }
    res.set('Cache-Control', 'no-store, private');
    res.json({ profile });
  } catch (err) {
    next(err);
  }
});

router.patch('/me/preferences', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      preferredLanguage: z.string().min(2).max(10).optional(),
      preferredCategories: z.array(z.string()).max(16).optional(),
      displayName: z.string().min(1).max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preferences payload' });
      return;
    }

    const user = req.user!;
    const existing = await articleRepository.getUserProfile(user.uid);
    const now = new Date().toISOString();

    const updated = await articleRepository.upsertUserProfile({
      uid: user.uid,
      email: user.email,
      displayName: parsed.data.displayName ?? existing?.displayName ?? user.displayName ?? 'Reader',
      role: user.role,
      preferredLanguage: parsed.data.preferredLanguage ?? existing?.preferredLanguage ?? 'en',
      preferredCategories:
        parsed.data.preferredCategories ?? existing?.preferredCategories ?? [],
      bookmarks: existing?.bookmarks ?? [],
      readingHistory: existing?.readingHistory ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    res.json({ profile: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/me/bookmarks/:articleId', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = req.user!;
    const articleId = String(req.params.articleId);
    const existing = await articleRepository.getUserProfile(user.uid);
    const now = new Date().toISOString();

    const bookmarks = new Set(existing?.bookmarks ?? []);
    if (bookmarks.has(articleId)) {
      bookmarks.delete(articleId);
    } else {
      bookmarks.add(articleId);
    }

    const updated = await articleRepository.upsertUserProfile({
      uid: user.uid,
      email: user.email,
      displayName: existing?.displayName ?? user.displayName ?? 'Reader',
      role: user.role,
      preferredLanguage: existing?.preferredLanguage ?? 'en',
      preferredCategories: existing?.preferredCategories ?? [],
      bookmarks: Array.from(bookmarks),
      readingHistory: existing?.readingHistory ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    res.json({ bookmarks: updated.bookmarks });
  } catch (err) {
    next(err);
  }
});

router.get('/me/bookmarks', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const profile = await articleRepository.getUserProfile(req.user!.uid);
    const ids = profile?.bookmarks ?? [];
    const articles = (
      await Promise.all(ids.map((id) => articleRepository.getById(id)))
    ).filter((a): a is NonNullable<typeof a> => Boolean(a));
    res.json({ articles });
  } catch (err) {
    next(err);
  }
});

router.post('/me/history', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = z
      .object({
        articleId: z.string(),
        slug: z.string(),
        title: z.string(),
      })
      .safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Invalid reading history payload' });
      return;
    }

    const user = req.user!;
    const existing = await articleRepository.getUserProfile(user.uid);
    const now = new Date().toISOString();

    const filtered = (existing?.readingHistory ?? []).filter(
      (h) => h.articleId !== body.data.articleId
    );
    const readingHistory = [
      { ...body.data, readAt: now },
      ...filtered,
    ].slice(0, 50);

    await articleRepository.upsertUserProfile({
      uid: user.uid,
      email: user.email,
      displayName: existing?.displayName ?? user.displayName ?? 'Reader',
      role: user.role,
      preferredLanguage: existing?.preferredLanguage ?? 'en',
      preferredCategories: existing?.preferredCategories ?? [],
      bookmarks: existing?.bookmarks ?? [],
      readingHistory,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
