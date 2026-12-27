import { describe, it, expect } from 'vitest';
import { dailyPublishCap, todayUtcDate } from '../services/dailyPublishCapService';

describe('daily publish cap service', () => {
  it('returns a UTC date in YYYY-MM-DD format', () => {
    expect(todayUtcDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('fails closed (blocks) when no Firestore is configured', async () => {
    const result = await dailyPublishCap.tryReserveAndPublish('test-article-id', {
      status: 'published',
    });
    expect(result.outcome).toBe('blocked');
    if (result.outcome === 'blocked') {
      expect(result.reason).toBe('counter_unavailable');
    }
  });

  it('reports metrics without throwing when Firestore is absent', async () => {
    const metrics = await dailyPublishCap.getMetricsSafe();
    expect(metrics).not.toBeNull();
    expect(metrics!.cap).toBe(125);
    expect(metrics!.date).toBe(todayUtcDate());
    expect(typeof metrics!.remaining).toBe('number');
  });

  it('never throws from getMetricsSafe (returns object)', async () => {
    const metrics = await dailyPublishCap.getMetricsSafe();
    expect(metrics).toHaveProperty('date');
    expect(metrics).toHaveProperty('cap');
    expect(metrics).toHaveProperty('remaining');
  });
});
