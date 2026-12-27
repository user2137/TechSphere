import { describe, it, expect } from 'vitest';
import { classifyGeminiError } from '../services/geminiService';
import { sanitizeErrorMessage } from '../services/aiQueueService';

describe('classifyGeminiError', () => {
  it('treats quota/rate-limit as retryable even on 403/429 wording', () => {
    const quota = classifyGeminiError(new Error('403 quota exceeded for this project'));
    expect(quota.retryable).toBe(true);
    expect(quota.permanentAuth).toBe(false);

    const rate = classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED quota'));
    expect(rate.retryable).toBe(true);
    expect(rate.permanentAuth).toBe(false);
  });

  it('treats invalid key/permission as permanent', () => {
    const invalid = classifyGeminiError(new Error('API_KEY_INVALID'));
    expect(invalid.permanentAuth).toBe(true);
    expect(invalid.retryable).toBe(false);
  });

  it('treats 5xx and network errors as retryable', () => {
    expect(classifyGeminiError(new Error('503 unavailable')).retryable).toBe(true);
    expect(classifyGeminiError(new Error('fetch failed')).retryable).toBe(true);
  });

  describe('aiQueueService error sanitization', () => {
    it('redacts long tokens and bearer secrets', () => {
      const out = sanitizeErrorMessage(
        'key AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ01234 Bearer abcdefghijklmnopqrstuvwxyz123'
      );
      expect(out).not.toContain('AIzaSy');
      expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz');
      expect(out).toContain('[redacted]');
    });

    it('caps length', () => {
      expect(sanitizeErrorMessage('word '.repeat(200))).toHaveLength(301);
    });
  });
});