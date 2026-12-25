import { describe, it, expect } from 'vitest';
import { formatPublishedDate, formatRelativeTime } from '../utils/articleHelpers';

describe('articleHelpers', () => {
  it('formats relative time and published dates in English', () => {
    const now = new Date().toISOString();
    expect(formatRelativeTime(now)).toBe('Just now');

    const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    expect(formatRelativeTime(twoHoursAgo)).toBe('2h ago');

    const formatted = formatPublishedDate('2026-12-23T10:30:00.000Z');
    expect(formatted).toContain('2026');
  });
});
