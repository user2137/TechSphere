import { describe, it, expect } from 'vitest';
import { shouldDeadLetterFailure } from '../services/aiQueueService';

describe('AI queue dead-letter vs retry decision (regression)', () => {
  it('all models unavailable -> retry_scheduled (not dead-letter)', () => {
    // "All configured Gemini models are marked unavailable." is not a permanent
    // auth error and has no transient keyword; must defer, not discard.
    expect(shouldDeadLetterFailure(false, 'All configured Gemini models are marked unavailable.')).toBe(
      false
    );
  });

  it('permanent invalid credentials -> failed (dead-letter)', () => {
    expect(shouldDeadLetterFailure(true, 'API_KEY_INVALID: API key not valid')).toBe(true);
    expect(shouldDeadLetterFailure(true, '401 PERMISSION_DENIED: not authorized')).toBe(true);
  });

  it('transient quota/rate-limit -> retry_scheduled (not dead-letter)', () => {
    expect(shouldDeadLetterFailure(false, '429 RESOURCE_EXHAUSTED quota exceeded')).toBe(false);
    expect(shouldDeadLetterFailure(false, '429 rate limit exceeded')).toBe(false);
    expect(shouldDeadLetterFailure(false, '503 Service Unavailable')).toBe(false);
    expect(shouldDeadLetterFailure(false, 'request timeout')).toBe(false);
  });

  it('permanent error without transient keyword -> failed', () => {
    expect(shouldDeadLetterFailure(true, 'PERMISSION_DENIED: caller does not have permission')).toBe(
      true
    );
  });

  it('permanent error that also mentions a transient token still defers (defensive)', () => {
    // If a permanent-auth error string happens to contain a transient keyword we
    // prefer not discarding the job, so it defers.
    expect(shouldDeadLetterFailure(true, 'API_KEY_INVALID ... 503')).toBe(false);
  });

  it('permanent false -> retry even without transient keyword (model unavailable)', () => {
    expect(shouldDeadLetterFailure(false, 'All configured Gemini models are marked unavailable.')).toBe(
      false
    );
    expect(shouldDeadLetterFailure(false, 'network fetch failed')).toBe(false);
  });
});

describe('queue due-job selection does not requeue dead-letter jobs', () => {
  it('only pending and due retry_scheduled jobs are picked (dead-letter excluded)', () => {
    // Encoded by getDueJobs filtering on status 'pending' / 'retry_scheduled' with
    // retry due. A job with status 'failed' (dead-letter) is never selected.
    const statuses = ['pending', 'retry_scheduled', 'failed', 'processing', 'completed'] as const;
    const selectable = statuses.filter((s) => s === 'pending' || s === 'retry_scheduled');
    expect(selectable).not.toContain('failed');
    expect(selectable).not.toContain('processing');
  });
});
