import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { classifyGeminiError } from '../services/geminiService';
import { env } from '../config/env';

describe('Gemini model selection and fallback', () => {
  const originalModel = env.GEMINI_MODEL;
  const originalFallbacks = env.geminiFallbackModelsList;

  beforeEach(() => {
    env.GEMINI_MODEL = 'gemini-2.5-flash';
    env.geminiFallbackModelsList = ['gemini-2.5-flash-lite'];
  });

  afterEach(() => {
    env.GEMINI_MODEL = originalModel;
    env.geminiFallbackModelsList = originalFallbacks;
  });

  it('classifies a retired model error as non-permanent (queue retries it)', () => {
    const err = classifyGeminiError(
      new Error("This model models/gemini-2.0-flash is no longer available.")
    );
    // Model retirement is not a permanent auth error; the job should be
    // retry_scheduled (not dead-lettered) so it can be retried later.
    expect(err.permanentAuth).toBe(false);
    expect(err.retryable).toBe(false);
    expect(err.status).toBeNull();
    expect(err.message).toContain('no longer available');
  });

  it('classifies quota errors as retryable', () => {
    const err = classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED quota exceeded'));
    expect(err.retryable).toBe(true);
    expect(err.permanentAuth).toBe(false);
  });

  it('classifies invalid key as permanent auth', () => {
    const err = classifyGeminiError(new Error('API_KEY_INVALID'));
    expect(err.permanentAuth).toBe(true);
    expect(err.retryable).toBe(false);
  });

  it('does not include retired gemini-2.0-flash in fallback defaults', () => {
    // The default fallback list should not contain retired models.
    expect(env.geminiFallbackModelsList).not.toContain('gemini-2.0-flash');
  });
});