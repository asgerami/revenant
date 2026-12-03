// Server-only: never import from client components. Lazy so builds and tests need no database.
import net from 'node:net';
import type { JsonValue, PersistentCache } from '@revenant/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaCache, type PrismaCacheClient } from './cache/prisma-cache';

/** Small pool: serverless instances multiply, and Neon's pooler fronts the real limit. */
export const DB_POOL_MAX = 3;
export const DB_CONNECTION_TIMEOUT_MS = 5000;
export const DB_IDLE_TIMEOUT_MS = 10_000;

export interface DbEnv {
  DATABASE_URL?: string | undefined;
  NODE_ENV?: string | undefined;
}

export interface DbDeps {
  createClient(connectionString: string): PrismaCacheClient;
  warn(message: string): void;
}

/**
 * Node's happy-eyeballs gives each resolved address 250 ms by default. Neon hosts resolve to
 * several addresses, so a busy event loop or a slow link fails new pool connections with
 * ETIMEDOUT long before `connectionTimeoutMillis`. pg exposes no per-socket option for this.
 */
export const DB_SOCKET_ATTEMPT_TIMEOUT_MS = 1000;

/** Raises (never lowers) the process-wide per-address connect attempt timeout. Idempotent. */
export function tuneSocketConnect(): void {
  if (net.getDefaultAutoSelectFamilyAttemptTimeout() < DB_SOCKET_ATTEMPT_TIMEOUT_MS) {
    net.setDefaultAutoSelectFamilyAttemptTimeout(DB_SOCKET_ATTEMPT_TIMEOUT_MS);
  }
}

function defaultCreateClient(connectionString: string): PrismaCacheClient {
  tuneSocketConnect();
  const adapter = new PrismaPg({
    connectionString,
    max: DB_POOL_MAX,
    connectionTimeoutMillis: DB_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: DB_IDLE_TIMEOUT_MS,
  });
  return new PrismaClient({ adapter }) as unknown as PrismaCacheClient;
}

export interface PersistentCacheHandle {
  cache: PersistentCache<JsonValue>;
  /** Opens the pool's connections in the background so a scan's first lookups do not pay for TLS setup. */
  warm(): void;
}

/**
 * Builds the persistent cache, or null when no database is configured. A missing URL
 * never throws: scans fall back to memory, with one warning.
 */
export function createPersistentCache(env: DbEnv, deps: Partial<DbDeps> = {}): PersistentCacheHandle | null {
  const warn = deps.warn ?? console.warn;
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    warn('[revenant] DATABASE_URL is not set; persistent cache disabled, scans use memory only.');
    return null;
  }
  let client: PrismaCacheClient;
  try {
    client = (deps.createClient ?? defaultCreateClient)(url);
  } catch {
    // Never include the error: driver messages may echo the connection string.
    warn('[revenant] Could not initialise the database client; persistent cache disabled.');
    return null;
  }
  const warm = (): void => {
    for (let i = 0; i < DB_POOL_MAX; i++) {
      // A cheap indexed lookup on a key that never exists. Failures are left to the scan's own warnings.
      client.cacheEntry
        .findUnique({
          where: { namespace_key: { namespace: '__warmup__', key: '__warmup__' } },
          select: { value: true, expiresAt: true },
        })
        .catch(() => undefined);
    }
  };
  return { cache: new PrismaCache(client), warm };
}

interface Holder {
  resolved: boolean;
  handle: PersistentCacheHandle | null;
  lastWarmAt: number;
}

const globalForCache = globalThis as unknown as { __revenantCache?: Holder };

/** Lazy process-wide singleton (survives Next.js dev hot reloads). */
export function getPersistentCache(): PersistentCache<JsonValue> | undefined {
  if (typeof window !== 'undefined') throw new Error('getPersistentCache is server-only');
  const holder = (globalForCache.__revenantCache ??= { resolved: false, handle: null, lastWarmAt: 0 });
  if (!holder.resolved) {
    holder.handle = createPersistentCache(process.env);
    holder.resolved = true;
  }
  if (!holder.handle) return undefined;
  // Idle connections close after DB_IDLE_TIMEOUT_MS; re-warm when they may be gone.
  const now = Date.now();
  if (now - holder.lastWarmAt > DB_IDLE_TIMEOUT_MS) {
    holder.lastWarmAt = now;
    holder.handle.warm();
  }
  return holder.handle.cache;
}
