import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { GeminiService, classifyGeminiError, sanitizeGeminiErrorForHealth } from '../services/geminiService';
import { articleRepository } from '../services/articleRepository';
import { env } from '../config/env';

describe('Gemini health reporting (cold start / verified / degraded)', () => {
  const originalKey = env.GEMINI_API_KEY;

  beforeEach(() => {
    // Simulate a configured API key so health logic runs (no real call in these tests).
    env.GEMINI_API_KEY = 'AIzaTestKeyForHealthDiagnostics1234567890';
  });

  afterEach(() => {
    env.GEMINI_API_KEY = originalKey;
  });

  it('reports unknown (not healthy) on a fresh instance with no generation evidence', () => {
    const svc = new GeminiService();
    const h = svc.getHealthStatus();
    expect(h.status).toBe('unknown');
    expect(h.generationVerified).toBe(false);
    expect(h.lastGenerationTestAt).toBeUndefined();
  });

  it('classifies permanent invalid credentials as permanent auth', () => {
    const c = classifyGeminiError(new Error('API_KEY_INVALID: bad key'));
    expect(c.permanentAuth).toBe(true);
    expect(c.retryable).toBe(false);
  });

  it('classifies model-retirement as non-permanent (queue retries, not dead-letters)', () => {
    const c = classifyGeminiError(new Error('This model models/gemini-2.0-flash is no longer available.'));
    expect(c.permanentAuth).toBe(false);
    expect(c.retryable).toBe(false);
  });

  it('sanitizes API keys / long tokens in error messages before exposure', () => {
    const sanitized = sanitizeGeminiErrorForHealth(
      '403 API key not valid for this project AIzaSECRETVALUE1234567890'
    );
    expect(sanitized).not.toContain('AIzaSECRETVALUE');
    expect(sanitized).toContain('[redacted]');
  });
});

describe('durable Gemini usage counter (safe when Firestore unavailable)', () => {
  it('recordGeminiAttempt is a safe no-op (never throws) when Firestore is not configured', async () => {
    await expect(
      articleRepository.recordGeminiAttempt({ success: true, isRetry: false })
    ).resolves.toBeUndefined();
    await expect(
      articleRepository.recordGeminiAttempt({ success: false, isRetry: true })
    ).resolves.toBeUndefined();
  });
});
