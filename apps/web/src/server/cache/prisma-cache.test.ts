import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@revenant/core';
import { PrismaCache, type PrismaCacheClient } from './prisma-cache';

interface Row {
  value: JsonValue;
  expiresAt: Date;
}

function fakeClient(): { client: PrismaCacheClient; rows: Map<string, Row>; calls: string[] } {
  const rows = new Map<string, Row>();
  const calls: string[] = [];
  const id = (ns: string, key: string): string => JSON.stringify([ns, key]);
  const client: PrismaCacheClient = {
    cacheEntry: {
      async findUnique({ where }) {
        calls.push('findUnique');
        const { namespace, key } = where.namespace_key;
        return rows.get(id(namespace, key)) ?? null;
      },
      async upsert({ where, create, update }) {
        calls.push('upsert');
        const { namespace, key } = where.namespace_key;
        const existing = rows.get(id(namespace, key));
        rows.set(id(namespace, key), existing ? { ...existing, ...update } : { value: create.value, expiresAt: create.expiresAt });
      },
      async deleteMany({ where }) {
        calls.push('deleteMany');
        const row = rows.get(id(where.namespace, where.key));
        if (row && (!where.expiresAt || row.expiresAt <= where.expiresAt.lte)) rows.delete(id(where.namespace, where.key));
      },
    },
  };
  return { client, rows, calls };
}

const NOW = new Date('2026-01-01T00:00:00.000Z');
const later = (ms: number): Date => new Date(NOW.getTime() + ms);

describe('PrismaCache', () => {
  it('returns unexpired rows and misses unknown keys', async () => {
    const { client } = fakeClient();
    const cache = new PrismaCache(client);
    await cache.set('ns', 'k', { a: 1 }, { now: NOW, expiresAt: later(1000) });
    expect(await cache.get('ns', 'k', { now: later(999) })).toEqual({ a: 1 });
    expect(await cache.get('ns', 'missing', { now: NOW })).toBeNull();
  });

  it('treats expiresAt == now as expired and deletes the row', async () => {
    const { client, rows } = fakeClient();
    const cache = new PrismaCache(client);
    await cache.set('ns', 'k', 'v', { now: NOW, expiresAt: later(1000) });
    expect(await cache.get('ns', 'k', { now: later(1000) })).toBeNull();
    expect(rows.size).toBe(0);
  });

  it('still reports a miss when opportunistic cleanup fails', async () => {
    const { client } = fakeClient();
    client.cacheEntry.deleteMany = async () => {
      throw new Error('cleanup failed');
    };
    const cache = new PrismaCache(client);
    await cache.set('ns', 'k', 'v', { now: NOW, expiresAt: later(1) });
    expect(await cache.get('ns', 'k', { now: later(5) })).toBeNull();
  });

  it('upserts on the composite key and refreshes the expiry', async () => {
    const { client, rows } = fakeClient();
    const cache = new PrismaCache(client);
    await cache.set('ns', 'k', 'one', { now: NOW, expiresAt: later(10) });
    await cache.set('ns', 'k', 'two', { now: NOW, expiresAt: later(20) });
    expect(rows.size).toBe(1);
    expect(await cache.get('ns', 'k', { now: later(15) })).toBe('two');
  });

  it('defaults the expiry to 24 hours', async () => {
    const { client, rows } = fakeClient();
    await new PrismaCache(client).set('ns', 'k', 'v', { now: NOW });
    expect(rows.values().next().value?.expiresAt.getTime()).toBe(NOW.getTime() + 24 * 3600 * 1000);
  });

  it('isolates namespaces and deletes only the addressed key', async () => {
    const { client } = fakeClient();
    const cache = new PrismaCache(client);
    await cache.set('a', 'k', 'A', { now: NOW, expiresAt: later(100) });
    await cache.set('b', 'k', 'B', { now: NOW, expiresAt: later(100) });
    expect(await cache.get('a', 'k', { now: NOW })).toBe('A');
    expect(await cache.get('b', 'k', { now: NOW })).toBe('B');
    await cache.delete('a', 'k');
    expect(await cache.get('a', 'k', { now: NOW })).toBeNull();
    expect(await cache.get('b', 'k', { now: NOW })).toBe('B');
  });

  it('propagates client errors unchanged', async () => {
    const { client } = fakeClient();
    const boom = new Error('connection refused');
    client.cacheEntry.findUnique = () => Promise.reject(boom);
    client.cacheEntry.upsert = () => Promise.reject(boom);
    const cache = new PrismaCache(client);
    await expect(cache.get('ns', 'k', { now: NOW })).rejects.toBe(boom);
    await expect(cache.set('ns', 'k', 'v', { now: NOW })).rejects.toBe(boom);
  });

  it('rejects bare null values (Prisma Json cannot store them)', async () => {
    const { client } = fakeClient();
    await expect(new PrismaCache(client).set('ns', 'k', null, { now: NOW })).rejects.toThrow(TypeError);
  });
});
