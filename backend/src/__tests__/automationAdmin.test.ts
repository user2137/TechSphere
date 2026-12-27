import { describe, it, expect } from 'vitest';
import { sanitizeErrorMessage } from '../services/aiQueueService';

describe('automation admin API sanitization', () => {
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

  it('leaves short generic errors unchanged', () => {
    expect(sanitizeErrorMessage('Firestore quota exceeded')).toBe('Firestore quota exceeded');
    expect(sanitizeErrorMessage(undefined)).toBe('Unknown error');
    expect(sanitizeErrorMessage('')).toBe('Unknown error');
  });
});