import { describe, it, expect } from 'vitest';
import { retentionService } from '../services/retentionService';

describe('retentionService expiry logic', () => {
  const retentionDays = 7;

  it('article aged 6 days 23 hours is kept', () => {
    const sixDays23hAgo = new Date(Date.now() - (6 * 24 + 23) * 60 * 60 * 1000).toISOString();
    expect(
      retentionService.shouldExpire({ publishedAt: sixDays23hAgo, status: 'published' }, retentionDays)
    ).toBe('keep');
  });

  it('article aged exactly 7 days expires', () => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    expect(
      retentionService.shouldExpire({ publishedAt: sevenDaysAgo, status: 'published' }, retentionDays)
    ).toBe('expire');
  });

  it('article aged 8 days expires', () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    expect(
      retentionService.shouldExpire({ publishedAt: eightDaysAgo, status: 'published' }, retentionDays)
    ).toBe('expire');
  });

  it('missing publishedAt returns review, not deleted', () => {
    expect(
      retentionService.shouldExpire({ status: 'published' }, retentionDays)
    ).toBe('review');
  });

  it('invalid publishedAt returns review, not deleted', () => {
    expect(
      retentionService.shouldExpire({ publishedAt: 'not-a-date', status: 'published' }, retentionDays)
    ).toBe('review');
  });

  it('non-published articles are kept', () => {
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    expect(
      retentionService.shouldExpire({ publishedAt: old, status: 'draft' }, retentionDays)
    ).toBe('keep');
    expect(
      retentionService.shouldExpire({ publishedAt: old, status: 'rejected' }, retentionDays)
    ).toBe('keep');
    expect(
      retentionService.shouldExpire({ publishedAt: old, status: 'pending_review' }, retentionDays)
    ).toBe('keep');
  });

  it('isArticleExpired returns false for old non-published articles', () => {
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    expect(retentionService.isArticleExpired({ publishedAt: old, status: 'draft' }, retentionDays)).toBe(false);
  });

  it('isArticleExpired returns false for missing publishedAt', () => {
    expect(retentionService.isArticleExpired({ status: 'published' }, retentionDays)).toBe(false);
  });

  it('expiry uses publishedAt + 7 days relative to now', () => {
    const now = Date.now();
    const sixDaysLater = new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString();
    const sevenDaysLater = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const eightDaysLater = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();

    expect(
      retentionService.shouldExpire({ publishedAt: sixDaysLater, status: 'published' }, 7)
    ).toBe('keep');
    expect(
      retentionService.shouldExpire({ publishedAt: sevenDaysLater, status: 'published' }, 7)
    ).toBe('expire');
    expect(
      retentionService.shouldExpire({ publishedAt: eightDaysLater, status: 'published' }, 7)
    ).toBe('expire');
  });
});
