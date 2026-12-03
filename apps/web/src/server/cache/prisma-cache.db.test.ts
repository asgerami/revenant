// Live Neon integration test. Skipped unless RUN_DB_TESTS=1 (see `pnpm --filter web test:db`).
import { afterAll, describe, expect, it } from 'vitest';
import { config } from 'dotenv';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { tuneSocketConnect } from '../db';
import { PrismaCache, type PrismaCacheClient } from './prisma-cache';

const enabled = process.env['RUN_DB_TESTS'] === '1';
if (enabled) tuneSocketConnect();
if (enabled) config({ path: path.resolve(__dirname, '../../../../../.env.local'), quiet: true });

const NS = `test-live-${process.pid}-${Date.now()}`;

describe.skipIf(!enabled)('PrismaCache against Neon', () => {
  const url = process.env['DATABASE_URL'];
  const prisma = enabled && url ? new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2, connectionTimeoutMillis: 15000 }) }) : null;
  const cache = new PrismaCache(prisma as unknown as PrismaCacheClient);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.cacheEntry.deleteMany({ where: { namespace: NS } }); // only this test's rows
    await prisma.$disconnect();
  });

  it('has a DATABASE_URL', () => {
    expect(url).toBeTruthy();
  });

  it('writes, reads back, expires and cleans up', async () => {
    const now = new Date();
    await cache.set(NS, 'fresh', { n: 1, s: 'x' }, { now, expiresAt: new Date(now.getTime() + 60_000) });
    expect(await cache.get(NS, 'fresh', { now })).toEqual({ n: 1, s: 'x' });

    await cache.set(NS, 'stale', { n: 2 }, { now, expiresAt: new Date(now.getTime() + 1000) });
    const afterExpiry = new Date(now.getTime() + 5000);
    expect(await cache.get(NS, 'stale', { now: afterExpiry })).toBeNull();
    expect(await prisma!.cacheEntry.count({ where: { namespace: NS, key: 'stale' } })).toBe(0);

    await cache.set(NS, 'fresh', { n: 3 }, { now, expiresAt: new Date(now.getTime() + 60_000) });
    expect(await cache.get(NS, 'fresh', { now })).toEqual({ n: 3 });
    await cache.delete(NS, 'fresh');
    expect(await cache.get(NS, 'fresh', { now })).toBeNull();
  });
});
