export const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const CACHE_NAMESPACES = {
  packageSignals: 'package-signals-v1',
  githubContents: 'github-contents-v1',
  scanSummary: 'scan-summary-v1',
} as const;

export type CacheNamespace = (typeof CACHE_NAMESPACES)[keyof typeof CACHE_NAMESPACES];

export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface CacheContext {
  now: Date;
  expiresAt?: Date;
  signal?: AbortSignal;
}

export interface PersistentCache<T> {
  get(namespace: string, key: string, context: CacheContext): Promise<T | null>;
  set(namespace: string, key: string, value: T, context: CacheContext): Promise<void>;
  delete?(namespace: string, key: string, context: CacheContext): Promise<void>;
}

export interface CacheCodec<T, Stored = JsonValue> {
  encode(value: T): Stored;
  decode(value: Stored): T;
}

export interface CacheWarning {
  code: 'persistent-cache-read-failed' | 'persistent-cache-write-failed';
  message: string;
  source: 'cache';
}

export type CacheLookup<T> =
  | {
      hit: true;
      value: T;
      source: 'memory' | 'persistent';
      warnings: CacheWarning[];
    }
  | {
      hit: false;
      value: null;
      warnings: CacheWarning[];
    };

export interface LayeredCacheOptions<T> {
  namespace: string;
  ttlMs?: number;
  memory?: Map<string, CacheEntry<T>>;
  persistent?: PersistentCache<JsonValue>;
  codec: CacheCodec<T, JsonValue>;
}

interface StoredCacheEntry {
  [key: string]: JsonValue;
  value: JsonValue;
  expiresAt: string;
}

const READ_WARNING: CacheWarning = {
  code: 'persistent-cache-read-failed',
  message: 'Persistent cache read failed; continuing without cached data.',
  source: 'cache',
};

const WRITE_WARNING: CacheWarning = {
  code: 'persistent-cache-write-failed',
  message: 'Persistent cache write failed; the computed result remains available.',
  source: 'cache',
};

function memoryKey(namespace: string, key: string): string {
  return JSON.stringify([namespace, key]);
}

function isStoredCacheEntry(value: JsonValue): value is StoredCacheEntry {
  if (value === null || Array.isArray(value) || typeof value !== 'object') {
    return false;
  }

  if (!Object.prototype.hasOwnProperty.call(value, 'value')) {
    return false;
  }

  const expiresAt = value['expiresAt'];
  return typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt));
}

function storedEntry(value: JsonValue, expiresAt: Date): JsonValue {
  return {
    value,
    expiresAt: expiresAt.toISOString(),
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  signal?.throwIfAborted();
}

/**
 * A memory-first cache with an optional JSON-safe persistent layer.
 *
 * Persistent values include their expiry so promotion into memory keeps the
 * original absolute expiry rather than extending the entry's lifetime.
 */
export class LayeredCache<T> {
  private readonly namespace: string;
  private readonly ttlMs: number;
  private readonly memory: Map<string, CacheEntry<T>>;
  private readonly persistent?: PersistentCache<JsonValue>;
  private readonly codec: CacheCodec<T, JsonValue>;

  constructor(options: LayeredCacheOptions<T>) {
    this.namespace = options.namespace;
    this.ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
    this.memory = options.memory ?? new Map<string, CacheEntry<T>>();
    this.persistent = options.persistent;
    this.codec = options.codec;
  }

  async get(key: string, context: CacheContext): Promise<CacheLookup<T>> {
    const namespacedKey = memoryKey(this.namespace, key);
    const memoryEntry = this.memory.get(namespacedKey);

    if (memoryEntry) {
      if (context.now.getTime() < memoryEntry.expiresAt) {
        return {
          hit: true,
          value: memoryEntry.value,
          source: 'memory',
          warnings: [],
        };
      }

      this.memory.delete(namespacedKey);
    }

    if (!this.persistent) {
      return { hit: false, value: null, warnings: [] };
    }

    try {
      throwIfAborted(context.signal);
      const persisted = await this.persistent.get(this.namespace, key, context);

      if (persisted === null) {
        return { hit: false, value: null, warnings: [] };
      }

      if (!isStoredCacheEntry(persisted)) {
        await this.deletePersistent(key, context);
        return { hit: false, value: null, warnings: [{ ...READ_WARNING }] };
      }

      const expiresAt = Date.parse(persisted.expiresAt);
      if (context.now.getTime() >= expiresAt) {
        await this.deletePersistent(key, context);
        return { hit: false, value: null, warnings: [] };
      }

      let value: T;
      try {
        value = this.codec.decode(persisted.value);
      } catch {
        await this.deletePersistent(key, context);
        return { hit: false, value: null, warnings: [{ ...READ_WARNING }] };
      }

      this.memory.set(namespacedKey, { value, expiresAt });

      return {
        hit: true,
        value,
        source: 'persistent',
        warnings: [],
      };
    } catch {
      if (context.signal?.aborted) {
        throwIfAborted(context.signal);
      }

      return { hit: false, value: null, warnings: [{ ...READ_WARNING }] };
    }
  }

  async set(key: string, value: T, context: CacheContext): Promise<CacheWarning[]> {
    const expiresAt = context.expiresAt ?? new Date(context.now.getTime() + this.ttlMs);
    this.memory.set(memoryKey(this.namespace, key), {
      value,
      expiresAt: expiresAt.getTime(),
    });

    if (!this.persistent) {
      return [];
    }

    try {
      const encoded = this.codec.encode(value);
      throwIfAborted(context.signal);
      await this.persistent.set(
        this.namespace,
        key,
        storedEntry(encoded, expiresAt),
        { ...context, expiresAt },
      );
      return [];
    } catch {
      if (context.signal?.aborted) {
        throwIfAborted(context.signal);
      }

      return [{ ...WRITE_WARNING }];
    }
  }

  private async deletePersistent(key: string, context: CacheContext): Promise<void> {
    if (!this.persistent?.delete) {
      return;
    }

    throwIfAborted(context.signal);
    await this.persistent.delete(this.namespace, key, context);
  }
}

// Existing synchronous memory cache retained for current source callers.
export class MemoryCache<T> {
  private cache = new Map<string, CacheEntry<T>>();
  private ttlMs: number;

  constructor(ttlMs: number = DEFAULT_CACHE_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  get(key: string, now: Date = new Date()): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (now.getTime() >= entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    return entry.value;
  }

  set(key: string, value: T, now: Date = new Date()): void {
    this.cache.set(key, {
      value,
      expiresAt: now.getTime() + this.ttlMs,
    });
  }

  clear(): void {
    this.cache.clear();
  }

  size(): number {
    return this.cache.size;
  }
}
