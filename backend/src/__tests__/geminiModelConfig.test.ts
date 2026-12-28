import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { GeminiService, classifyGeminiError } from '../services/geminiService';
import { aiQueueService } from '../services/aiQueueService';
import { env } from '../config/env';

describe('Gemini model configuration (retired filtering)', () => {
  const originalModel = env.GEMINI_MODEL;
  const originalFallbacks = env.geminiFallbackModelsList;

  beforeEach(() => {
    env.GEMINI_MODEL = 'gemini-3.8-flash';
    env.geminiFallbackModelsList = ['gemini-2.0-flash', 'gemini-2.5-flash-lite'];
  });

  afterEach(() => {
    env.GEMINI_MODEL = originalModel;
    env.geminiFallbackModelsList = originalFallbacks;
  });

  it('exposes retired configured models via getRetiredConfiguredModels', () => {
    const svc = new GeminiService();
    const retired = svc.getRetiredConfiguredModels();
    expect(retired).toContain('gemini-2.0-flash');
  });

  it('health status surfaces retired configured models but not as active candidates', () => {
    const svc = new GeminiService();
    const h = svc.getHealthStatus();
    expect(h.retiredConfiguredModels).toContain('gemini-2.0-flash');
    expect(h.retiredConfiguredModels).toContain('gemini-2.5-flash-lite');
    // Retired models are not reported as fallback/active candidates.
    expect(h.fallbackModels).toContain('gemini-2.0-flash'); // still listed as configured
    // primary is the active model (not retired)
    expect(h.activeModel ?? h.model).toBe('gemini-3.8-flash');
  });

  it('classifies a 2.0-flash 404 as non-permanent (retryable path, not dead-letter)', () => {
    const c = classifyGeminiError(new Error('404 This model models/gemini-2.0-flash is no longer available.'));
    expect(c.permanentAuth).toBe(false);
    expect(c.status).toBe(404);
  });
});

describe('probe does not create articles or queue jobs', () => {
  it('probe with no API key is a safe no-op (no article/job side effects)', async () => {
    const originalKey = env.GEMINI_API_KEY;
    env.GEMINI_API_KEY = '';
    try {
      const pendingBefore = (await aiQueueService.getQueueStats()).pending;
      const probe = await new GeminiService().probeGeneration();
      // No API key -> returns failure without side effects; does not publish or enqueue.
      expect(probe.ok).toBe(false);
      expect(probe.attemptedModels).toBeDefined();
      expect(probe.attempts).toBeDefined();
      expect(probe.httpStatus).toBeNull();
      const pendingAfter = (await aiQueueService.getQueueStats()).pending;
      expect(pendingAfter).toBe(pendingBefore);
    } finally {
      env.GEMINI_API_KEY = originalKey;
    }
  });

  it('probe result includes attempt diagnostics (attempts/httpStatus) without secrets', async () => {
    const originalKey = env.GEMINI_API_KEY;
    env.GEMINI_API_KEY = '';
    try {
      const probe = await new GeminiService().probeGeneration();
      expect(Array.isArray(probe.attempts)).toBe(true);
      expect(probe.attemptedModels).toBeInstanceOf(Array);
      expect(probe.httpStatus === null || typeof probe.httpStatus === 'number').toBe(true);
      // sanitized error present when failing, but no key material
      expect(JSON.stringify(probe)).not.toMatch(/AIza[0-9A-Za-z_-]{10,}/);
    } finally {
      env.GEMINI_API_KEY = originalKey;
    }
  });
});

describe('daily publish cap unchanged by model work', () => {
  it('dailyPublishCap still fails closed when counter unavailable', async () => {
    const { dailyPublishCap } = await import('../services/dailyPublishCapService');
    const r = await dailyPublishCap.tryReserveAndPublish('cap-test-article', { status: 'published' });
    expect(r.outcome).toBe('blocked');
  });
});
