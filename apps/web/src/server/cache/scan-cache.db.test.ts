// Live end-to-end: two real scans through scanRepository with the Neon cache. Opt-in via RUN_DB_TESTS=1.
// Each scan imports a fresh copy of @revenant/core (vi.resetModules) so its in-process source
// caches are empty; only Postgres can make the second scan warm.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { config } from 'dotenv';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { createPersistentCache, tuneSocketConnect } from '../db';

const enabled = process.env['RUN_DB_TESTS'] === '1';
if (enabled) tuneSocketConnect();
if (enabled) config({ path: path.resolve(__dirname, '../../../../../.env.local'), quiet: true });

const REPO = process.env['DB_TEST_REPO'] ?? 'sindresorhus/p-map';

describe.skipIf(!enabled)('scanRepository with the Neon cache', () => {
  const url = process.env['DATABASE_URL'];
  const prisma =
    enabled && url
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 3, connectionTimeoutMillis: 15000 }) })
      : null;
  const before = new Set<string>();
  const id = (r: { namespace: string; key: string }): string => `${r.namespace}\u0000${r.key}`;
  const namespaces = ['package-signals-v1', 'github-contents-v1'];

  afterAll(async () => {
    if (!prisma) return;
    // Remove only rows this test created.
    const rows = await prisma.cacheEntry.findMany({ where: { namespace: { in: namespaces } }, select: { namespace: true, key: true } });
    for (const r of rows) {
      if (!before.has(id(r))) await prisma.cacheEntry.deleteMany({ where: { namespace: r.namespace, key: r.key } });
    }
    await prisma.$disconnect();
  });

  it('warm scan makes fewer source calls than cold', async () => {
    const existing = await prisma!.cacheEntry.findMany({ where: { namespace: { in: namespaces } }, select: { namespace: true, key: true } });
    for (const r of existing) before.add(id(r));
    // Production wiring (db.ts): small pool, socket tuning, warm-up, default 1.5 s bound.
    const handle = createPersistentCache({ DATABASE_URL: url }, { warn: () => undefined });
    if (!handle) throw new Error('persistent cache unavailable');
    const cache = handle.cache;
    const timeoutEnv = process.env['DB_TEST_TIMEOUT_MS'];
    const persistentCacheTimeoutMs = timeoutEnv ? Number(timeoutEnv) : undefined;
    const realFetch = globalThis.fetch;
    let calls: Record<string, number> = {};
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const host = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).host;
      calls[host] = (calls[host] ?? 0) + 1;
      return realFetch(input, init);
    }) as typeof fetch;

    const scan = async () => {
      handle.warm();
      vi.resetModules();
      const core = await import('@revenant/core');
      calls = {};
      const start = Date.now();
      const gen = core.scanRepository(
        { type: 'github', repo: REPO },
        { githubToken: process.env['GITHUB_TOKEN'] || undefined, persistentCache: cache, ...(persistentCacheTimeoutMs ? { persistentCacheTimeoutMs } : {}) }
      );
      let results = 0;
      const warnings: string[] = [];
      for (;;) {
        const step = await gen.next();
        if (step.done) {
          warnings.push(...step.value.warnings.map((w) => w.code));
          return { ms: Date.now() - start, calls: { ...calls }, results, warnings };
        }
        if (step.value.type === 'result') {
          results++;
          warnings.push(...step.value.warnings.map((w) => w.code));
        }
      }
    };
    const countRows = async (): Promise<number> =>
      (await prisma!.cacheEntry.findMany({ where: { namespace: { in: namespaces } }, select: { namespace: true, key: true } })).filter(
        (r) => !before.has(id(r))
      ).length;

    try {
      const cold = await scan();
      const rowsWritten = await countRows();
      const warm = await scan();
      const sum = (c: Record<string, number>): number => Object.values(c).reduce((a, b) => a + b, 0);
      const report = JSON.stringify({ repo: REPO, persistentCacheTimeoutMs, cold, warm, rowsWritten, coldCalls: sum(cold.calls), warmCalls: sum(warm.calls) });
      console.log(report);
      if (process.env['DB_TEST_REPORT']) writeFileSync(process.env['DB_TEST_REPORT'], report);
      expect(warm.results).toBe(cold.results);
      expect(rowsWritten).toBeGreaterThan(0);
      expect(sum(warm.calls)).toBeLessThan(sum(cold.calls));
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
