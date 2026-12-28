import { describe, it, expect } from 'vitest';
import http from 'http';
import app from '../index';
import { aiQueueService } from '../services/aiQueueService';
import { geminiService } from '../services/geminiService';

async function withServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Admin AI testing panel: authorization & validation', () => {
  it('POST /api/admin/gemini/probe requires admin (401 without token)', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/admin/gemini/probe`, { method: 'POST' });
      expect(res.status).toBe(401);
    });
  });

  it('POST /api/admin/ai/run-batch requires admin (401 without token)', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/admin/ai/run-batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ maxJobs: 3 }),
      });
      expect(res.status).toBe(401);
    });
  });
});

describe('runBoundedTestBatch safety', () => {
  it('stops before starting when the daily counter is unavailable (fail-closed)', async () => {
    // In this test environment Firestore is not configured, so the counter is
    // unavailable -> the batch must not process any jobs.
    const result = await aiQueueService.runBoundedTestBatch(3);
    expect(result.stoppedReason).toBeTruthy();
    expect(result.perJob).toHaveLength(0);
    expect(result.summary.picked).toBe(0);
    expect(result.summary.completed).toBe(0);
  });
});

describe('gemini probe rate limiting', () => {
  it('second probe within the cooldown is skipped', async () => {
    // No API key in test env -> first probe returns not-configured but still
    // records the probe time; a second immediate probe should be rate-limited.
    const first = await geminiService.probeGeneration();
    expect(first).toHaveProperty('ok');
    const second = await geminiService.probeGeneration();
    expect(second.skipped).toBeTruthy();
    expect(second.ok).toBe(false);
  });
});
