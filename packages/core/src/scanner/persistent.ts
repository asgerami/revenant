// Persistent-cache composition for the scanner: bounded, fail-open, per-scan circuit breaker.
import {
  CACHE_NAMESPACES,
  DEFAULT_CACHE_TTL_MS,
  LayeredCache,
  type CacheCodec,
  type CacheContext,
  type JsonValue,
  type PersistentCache,
} from '../cache.js';
import type { PackageSignals } from '../types.js';
import { packageSignalsToWire, parsePackageSignalsWire } from './wire.js';

/** Upper bound for any single persistent-cache operation. */
export const PERSISTENT_CACHE_OP_TIMEOUT_MS = 1500;

export class PersistentCacheUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersistentCacheUnavailableError';
  }
}

/**
 * Bound for operations issued before the store has answered once in this scan. Those may
 * include connection setup or a serverless database waking up, which a 1.5 s bound would
 * misreport as an outage and trip the breaker for the whole scan.
 */
export const PERSISTENT_CACHE_CONNECT_TIMEOUT_MS = 5000;
export interface GuardedCacheOptions {
  timeoutMs?: number;
  /** Bound until the first successful operation. Defaults to `timeoutMs` when that is set, else 5000 ms. */
  connectTimeoutMs?: number;
}

/**
 * Wraps a persistent cache so no operation exceeds `timeoutMs`, and after the first
 * failure or timeout every later operation fails immediately (circuit breaker). A down
 * cache therefore costs a scan at most one timeout, never one per dependency.
 */
export function createGuardedPersistentCache(
  inner: PersistentCache<JsonValue>,
  options: GuardedCacheOptions = {}
): PersistentCache<JsonValue> {
  const timeoutMs = options.timeoutMs ?? PERSISTENT_CACHE_OP_TIMEOUT_MS;
  const connectTimeoutMs = options.connectTimeoutMs ?? options.timeoutMs ?? PERSISTENT_CACHE_CONNECT_TIMEOUT_MS;
  let tripped = false;
  let answered = false;
  const run = <R>(op: (() => Promise<R>) | undefined, signal?: AbortSignal): Promise<R> => {
    if (tripped || !op) return Promise.reject(new PersistentCacheUnavailableError('persistent cache disabled for this scan'));
    const budget = answered ? timeoutMs : Math.max(timeoutMs, connectTimeoutMs);
    return new Promise<R>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const onAbort = (): void => done(() => reject(signal?.reason ?? new Error('aborted')));
      const timer = setTimeout(() => {
        tripped = true;
        done(() => reject(new PersistentCacheUnavailableError('persistent cache operation timed out')));
      }, budget);
      signal?.addEventListener('abort', onAbort, { once: true });
      let pending: Promise<R>;
      try {
        pending = op();
      } catch (e) {
        tripped = true;
        done(() => reject(e));
        return;
      }
      pending.then(
        (v) =>
          done(() => {
            answered = true;
            resolve(v);
          }),
        (e) => {
          tripped = true;
          done(() => reject(e));
        }
      );
    });
  };
  const guarded: PersistentCache<JsonValue> = {
    get: (ns, key, ctx) => run(() => inner.get(ns, key, ctx), ctx.signal),
    set: (ns, key, value, ctx) => run(() => inner.set(ns, key, value, ctx), ctx.signal),
  };
  if (inner.delete) {
    const del = inner.delete.bind(inner);
    guarded.delete = (ns: string, key: string, ctx: CacheContext) => run(() => del(ns, key, ctx), ctx.signal);
  }
  return guarded;
}

interface SignalRecord {
  [key: string]: JsonValue;
  complete: true;
  signals: JsonValue;
}

export const packageSignalsCodec: CacheCodec<PackageSignals, JsonValue> = {
  encode(value) {
    const record: SignalRecord = {
      complete: true,
      signals: packageSignalsToWire(value) as unknown as JsonValue,
    };
    return record;
  },
  decode(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || value['complete'] !== true) {
      throw new Error('Invalid cached signal record');
    }
    return parsePackageSignalsWire(value['signals']);
  },
};

export const stringCodec: CacheCodec<string, JsonValue> = {
  encode: (value) => value,
  decode(value) {
    if (typeof value !== 'string') throw new Error('Invalid cached file');
    return value;
  },
};

export function packageSignalsCacheKey(name: string, version: string): string {
  return `${encodeURIComponent(name)}@${version}`;
}

export function createPackageSignalsCache(persistent: PersistentCache<JsonValue>): LayeredCache<PackageSignals> {
  return new LayeredCache<PackageSignals>({
    namespace: CACHE_NAMESPACES.packageSignals,
    ttlMs: DEFAULT_CACHE_TTL_MS,
    persistent,
    codec: packageSignalsCodec,
  });
}

const githubContentsMemory = new Map<string, { value: string; expiresAt: number }>();

export function createGithubContentsCache(persistent: PersistentCache<JsonValue>): LayeredCache<string> {
  return new LayeredCache<string>({
    namespace: CACHE_NAMESPACES.githubContents,
    ttlMs: DEFAULT_CACHE_TTL_MS,
    memory: githubContentsMemory,
    persistent,
    codec: stringCodec,
  });
}
