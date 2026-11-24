import { describe, expect, it } from 'vitest';
import {
  CACHE_NAMESPACES,
  DEFAULT_CACHE_TTL_MS,
  LayeredCache,
  MemoryCache,
  type CacheCodec,
  type CacheContext,
  type CacheEntry,
  type JsonValue,
  type PersistentCache,
} from './cache.js';

const numberCodec: CacheCodec<number> = {
  encode: (value) => ({ amount: value }),
  decode: (value) => {
    if (
      value === null ||
      Array.isArray(value) ||
      typeof value !== 'object' ||
      typeof value['amount'] !== 'number'
    ) {
      throw new TypeError('Invalid cached number');
    }

    return value['amount'];
  },
};

class FakePersistentCache implements PersistentCache<JsonValue> {
  readonly entries = new Map<string, JsonValue>();
  getCalls = 0;
  setCalls = 0;
  deleteCalls = 0;
  readError: Error | undefined;
  writeError: Error | undefined;
  lastSetContext: CacheContext | undefined;

  get(namespace: string, key: string): Promise<JsonValue | null> {
    this.getCalls += 1;
    if (this.readError) {
      return Promise.reject(this.readError);
    }

    return Promise.resolve(this.entries.get(this.storageKey(namespace, key)) ?? null);
  }

  set(
    namespace: string,
    key: string,
    value: JsonValue,
    context: CacheContext,
  ): Promise<void> {
    this.setCalls += 1;
    this.lastSetContext = context;
    if (this.writeError) {
      return Promise.reject(this.writeError);
    }

    this.entries.set(this.storageKey(namespace, key), value);
    return Promise.resolve();
  }

  delete(namespace: string, key: string): Promise<void> {
    this.deleteCalls += 1;
    this.entries.delete(this.storageKey(namespace, key));
    return Promise.resolve();
  }

  seed(namespace: string, key: string, value: JsonValue): void {
    this.entries.set(this.storageKey(namespace, key), value);
  }

  private storageKey(namespace: string, key: string): string {
    return JSON.stringify([namespace, key]);
  }
}

function context(now: Date, expiresAt?: Date, signal?: AbortSignal): CacheContext {
  return { now, expiresAt, signal };
}

function cache(
  persistent?: PersistentCache<JsonValue>,
  options: {
    namespace?: string;
    memory?: Map<string, CacheEntry<number>>;
    ttlMs?: number;
  } = {},
): LayeredCache<number> {
  return new LayeredCache({
    namespace: options.namespace ?? CACHE_NAMESPACES.packageSignals,
    codec: numberCodec,
    persistent,
    memory: options.memory,
    ttlMs: options.ttlMs,
  });
}

describe('MemoryCache', () => {
  it('preserves synchronous reads, expiry, clear, and size behavior', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const memory = new MemoryCache<number>(1_000);

    memory.set('package', 0, now);
    expect(memory.get('package', new Date(now.getTime() + 999))).toBe(0);
    expect(memory.size()).toBe(1);
    expect(memory.get('package', new Date(now.getTime() + 1_000))).toBeNull();
    expect(memory.size()).toBe(0);

    memory.set('package', 1, now);
    memory.clear();
    expect(memory.get('package', now)).toBeNull();
  });
});

describe('LayeredCache', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');

  it('uses a fresh memory hit without reading persistent storage', async () => {
    const persistent = new FakePersistentCache();
    const layered = cache(persistent);

    await layered.set('left-pad@1.3.0', 7, context(now));
    persistent.getCalls = 0;

    await expect(layered.get('left-pad@1.3.0', context(now))).resolves.toEqual({
      hit: true,
      value: 7,
      source: 'memory',
      warnings: [],
    });
    expect(persistent.getCalls).toBe(0);
  });

  it('decodes and promotes a persistent hit into memory', async () => {
    const persistent = new FakePersistentCache();
    const writer = cache(persistent);
    const reader = cache(persistent);

    await writer.set('request@2.88.2', 12, context(now));

    await expect(reader.get('request@2.88.2', context(now))).resolves.toEqual({
      hit: true,
      value: 12,
      source: 'persistent',
      warnings: [],
    });
    expect(persistent.getCalls).toBe(1);

    await expect(reader.get('request@2.88.2', context(now))).resolves.toMatchObject({
      hit: true,
      value: 12,
      source: 'memory',
    });
    expect(persistent.getCalls).toBe(1);
  });

  it('treats the exact expiry boundary as a miss in both layers', async () => {
    const persistent = new FakePersistentCache();
    const writer = cache(persistent, { ttlMs: 1_000 });
    const expiry = new Date(now.getTime() + 1_000);

    await writer.set('key', 1, context(now));
    await expect(writer.get('key', context(new Date(expiry.getTime() - 1)))).resolves.toMatchObject({
      hit: true,
      source: 'memory',
    });
    await expect(writer.get('key', context(expiry))).resolves.toEqual({
      hit: false,
      value: null,
      warnings: [],
    });

    const reader = cache(persistent, { ttlMs: 1_000 });
    await expect(reader.get('key', context(expiry))).resolves.toEqual({
      hit: false,
      value: null,
      warnings: [],
    });
    expect(persistent.deleteCalls).toBeGreaterThan(0);
  });

  it('uses the default TTL and supplies the absolute expiry to persistent storage', async () => {
    const persistent = new FakePersistentCache();
    const layered = cache(persistent);

    await expect(layered.set('key', 3, context(now))).resolves.toEqual([]);

    expect(persistent.lastSetContext?.expiresAt).toEqual(
      new Date(now.getTime() + DEFAULT_CACHE_TTL_MS),
    );
  });

  it('uses an explicit expiry without extending it during persistent promotion', async () => {
    const persistent = new FakePersistentCache();
    const expiry = new Date(now.getTime() + 2_000);
    const writer = cache(persistent);
    const reader = cache(persistent);

    await writer.set('key', 4, context(now, expiry));
    await expect(
      reader.get('key', context(new Date(expiry.getTime() - 1))),
    ).resolves.toMatchObject({ hit: true, source: 'persistent', value: 4 });
    await expect(reader.get('key', context(expiry))).resolves.toEqual({
      hit: false,
      value: null,
      warnings: [],
    });
  });

  it('uses codecs and reports malformed or undecodable persistent values as read warnings', async () => {
    const persistent = new FakePersistentCache();
    const layered = cache(persistent);
    const expiresAt = new Date(now.getTime() + 1_000).toISOString();

    persistent.seed(CACHE_NAMESPACES.packageSignals, 'malformed', { amount: 1 });
    await expect(layered.get('malformed', context(now))).resolves.toMatchObject({
      hit: false,
      warnings: [{ code: 'persistent-cache-read-failed', source: 'cache' }],
    });

    persistent.seed(CACHE_NAMESPACES.packageSignals, 'bad-codec', {
      value: { amount: 'not-a-number' },
      expiresAt,
    });
    await expect(layered.get('bad-codec', context(now))).resolves.toMatchObject({
      hit: false,
      warnings: [{ code: 'persistent-cache-read-failed', source: 'cache' }],
    });
    expect(persistent.deleteCalls).toBe(2);
  });

  it('isolates identical keys by namespace in shared memory and persistent storage', async () => {
    const persistent = new FakePersistentCache();
    const memory = new Map<string, CacheEntry<number>>();
    const packageCache = cache(persistent, {
      namespace: CACHE_NAMESPACES.packageSignals,
      memory,
    });
    const contentsCache = cache(persistent, {
      namespace: CACHE_NAMESPACES.githubContents,
      memory,
    });

    await packageCache.set('same-key', 1, context(now));
    await contentsCache.set('same-key', 2, context(now));

    await expect(packageCache.get('same-key', context(now))).resolves.toMatchObject({ value: 1 });
    await expect(contentsCache.get('same-key', context(now))).resolves.toMatchObject({ value: 2 });
    expect(persistent.entries.size).toBe(2);
  });

  it('operates with memory only', async () => {
    const layered = cache();

    await expect(layered.set('key', 8, context(now))).resolves.toEqual([]);
    await expect(layered.get('key', context(now))).resolves.toMatchObject({
      hit: true,
      value: 8,
      source: 'memory',
      warnings: [],
    });
    await expect(layered.get('missing', context(now))).resolves.toEqual({
      hit: false,
      value: null,
      warnings: [],
    });
  });

  it('turns persistent read failure into a warned miss', async () => {
    const persistent = new FakePersistentCache();
    persistent.readError = new Error('contains sensitive connection details');
    const layered = cache(persistent);

    const result = await layered.get('key', context(now));

    expect(result).toMatchObject({
      hit: false,
      warnings: [{ code: 'persistent-cache-read-failed', source: 'cache' }],
    });
    expect(result.warnings[0]?.message).not.toContain('sensitive');
  });

  it('preserves the memory value and returns a warning when persistent write fails', async () => {
    const persistent = new FakePersistentCache();
    persistent.writeError = new Error('write failed');
    const layered = cache(persistent);

    await expect(layered.set('key', 9, context(now))).resolves.toMatchObject([
      { code: 'persistent-cache-write-failed', source: 'cache' },
    ]);
    await expect(layered.get('key', context(now))).resolves.toMatchObject({
      hit: true,
      value: 9,
      source: 'memory',
    });
  });

  it('checks an AbortSignal before persistent reads and writes', async () => {
    const reason = new Error('cancelled');
    const controller = new AbortController();
    controller.abort(reason);
    const persistent = new FakePersistentCache();
    const reader = cache(persistent);

    await expect(reader.get('missing', context(now, undefined, controller.signal))).rejects.toBe(
      reason,
    );
    await expect(
      reader.set('computed', 10, context(now, undefined, controller.signal)),
    ).rejects.toBe(reason);
    expect(persistent.getCalls).toBe(0);
    expect(persistent.setCalls).toBe(0);

    await expect(reader.get('computed', context(now))).resolves.toMatchObject({
      hit: true,
      value: 10,
      source: 'memory',
    });
  });
});
