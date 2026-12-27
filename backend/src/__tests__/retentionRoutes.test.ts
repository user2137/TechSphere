import { describe, it, expect } from 'vitest';
import http from 'http';
import app from '../index';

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

describe('Retention admin routes', () => {
  it('GET /api/admin/retention returns 401 without authentication', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/admin/retention`);
      expect(res.status).toBe(401);
    });
  });

  it('POST /api/admin/retention/run returns 401 without authentication', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/admin/retention/run`, { method: 'POST' });
      expect(res.status).toBe(401);
    });
  });

  it('GET /api/cron/retention returns 401 without CRON secret', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/cron/retention`);
      expect(res.status).toBe(401);
    });
  });

  it('GET /api/cron/retention returns 401 with wrong CRON secret', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/cron/retention`, {
        headers: { Authorization: 'Bearer wrong-secret' },
      });
      expect(res.status).toBe(401);
    });
  });
});
