import { describe, expect, it, vi } from 'vitest';
import { createPersistentCache, DB_POOL_MAX } from './db';
import { PrismaCache, type PrismaCacheClient } from './cache/prisma-cache';

const fakeClient = (): PrismaCacheClient & { findUnique: ReturnType<typeof vi.fn> } => {
  const findUnique = vi.fn(async () => null);
  return { findUnique, cacheEntry: { findUnique, upsert: vi.fn(), deleteMany: vi.fn() } };
};

describe('createPersistentCache', () => {
  it('returns null with one clear warning when DATABASE_URL is absent', () => {
    const warn = vi.fn();
    expect(createPersistentCache({ NODE_ENV: 'development' }, { warn })).toBeNull();
    expect(createPersistentCache({ NODE_ENV: 'production', DATABASE_URL: '  ' }, { warn })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]?.[0])).toContain('DATABASE_URL');
  });

  it('builds a PrismaCache from the URL and never logs it', () => {
    const url = 'postgresql://user:secret@example.invalid/db';
    const client = fakeClient();
    const createClient = vi.fn(() => client);
    const warn = vi.fn();
    const handle = createPersistentCache({ DATABASE_URL: url }, { createClient, warn });
    expect(handle?.cache).toBeInstanceOf(PrismaCache);
    expect(createClient).toHaveBeenCalledWith(url);
    expect(warn).not.toHaveBeenCalled();
  });

  it('warm() opens one lookup per pool slot and swallows failures', async () => {
    const client = fakeClient();
    client.findUnique.mockRejectedValue(new Error('down'));
    const handle = createPersistentCache({ DATABASE_URL: 'x' }, { createClient: () => client, warn: vi.fn() });
    expect(() => handle?.warm()).not.toThrow();
    await Promise.resolve();
    expect(client.findUnique).toHaveBeenCalledTimes(DB_POOL_MAX);
  });

  it('falls back to null with a generic warning when client construction throws', () => {
    const warn = vi.fn();
    const createClient = (): PrismaCacheClient => {
      throw new Error('bad url postgresql://user:secret@host/db');
    };
    expect(createPersistentCache({ DATABASE_URL: 'x' }, { createClient, warn })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('secret');
  });
});
