import type { CacheContext, JsonValue, PersistentCache } from '@revenant/core';

/** Minimal slice of the generated Prisma client that the adapter needs (mockable in tests). */
export interface CacheEntryRow {
  value: unknown;
  expiresAt: Date;
}

export interface CacheEntryKey {
  namespace_key: { namespace: string; key: string };
}

export interface CacheEntryDelegate {
  findUnique(args: { where: CacheEntryKey; select: { value: true; expiresAt: true } }): Promise<CacheEntryRow | null>;
  upsert(args: {
    where: CacheEntryKey;
    create: { namespace: string; key: string; value: JsonValue; expiresAt: Date };
    update: { value: JsonValue; expiresAt: Date };
  }): Promise<unknown>;
  deleteMany(args: { where: { namespace: string; key: string; expiresAt?: { lte: Date } } }): Promise<unknown>;
}

export interface PrismaCacheClient {
  cacheEntry: CacheEntryDelegate;
}

/** Fallback lifetime when the caller supplies no explicit expiry. */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * PersistentCache over Postgres. Errors propagate to the caller; the scanner's guarded
 * layer turns them into warnings, so this class never swallows failures silently.
 */
export class PrismaCache implements PersistentCache<JsonValue> {
  constructor(private readonly client: PrismaCacheClient) {}

  async get(namespace: string, key: string, context: CacheContext): Promise<JsonValue | null> {
    const row = await this.client.cacheEntry.findUnique({
      where: { namespace_key: { namespace, key } },
      select: { value: true, expiresAt: true },
    });
    if (!row) return null;
    if (row.expiresAt.getTime() > context.now.getTime()) return row.value as JsonValue;
    // Expired: remove opportunistically, guarded so a concurrent fresh write is not deleted.
    try {
      await this.client.cacheEntry.deleteMany({ where: { namespace, key, expiresAt: { lte: context.now } } });
    } catch {
      // Cleanup is best effort; the read is still a miss.
    }
    return null;
  }

  async set(namespace: string, key: string, value: JsonValue, context: CacheContext): Promise<void> {
    if (value === null) throw new TypeError('PrismaCache cannot store a bare null value');
    const expiresAt = context.expiresAt ?? new Date(context.now.getTime() + DEFAULT_TTL_MS);
    await this.client.cacheEntry.upsert({
      where: { namespace_key: { namespace, key } },
      create: { namespace, key, value, expiresAt },
      update: { value, expiresAt },
    });
  }

  async delete(namespace: string, key: string): Promise<void> {
    await this.client.cacheEntry.deleteMany({ where: { namespace, key } });
  }
}
