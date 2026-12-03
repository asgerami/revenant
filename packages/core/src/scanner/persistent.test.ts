import { describe, expect, it } from 'vitest';
import type { JsonValue, PersistentCache } from '../cache.js';
import type { ScanEvent, ScanSummary } from '../types.js';
import { MemoryCache } from '../cache.js';
import { scanLoadedRepository } from './engine.js';
import {
  createGuardedPersistentCache,
  packageSignalsCacheKey,
  packageSignalsCodec,
} from './persistent.js';
import { NOW, makeFakes, syntheticRepo } from './testkit.arbitraries.js';

function memoryStore(): PersistentCache<JsonValue> & { rows: Map<string, JsonValue>; gets: number } {
  const rows = new Map<string, JsonValue>();
  const store = {
    rows,
    gets: 0,
    async get(ns: string, key: string) {
      store.gets++;
      return rows.get(`${ns}|${key}`) ?? null;
    },
    async set(ns: string, key: string, value: JsonValue) {
      rows.set(`${ns}|${key}`, value);
    },
    async delete(ns: string, key: string) {
      rows.delete(`${ns}|${key}`);
    },
  };
  return store;
}

async function run(persistentCache: PersistentCache<JsonValue>) {
  const { deps, stats } = makeFakes({ pkgs: { 'pkg-a': { versions: ['1.0.0'] }, 'pkg-b': { versions: ['1.0.0'] } } });
  deps.cache = new MemoryCache(); // fresh in-memory layer: only the persistent store can warm it
  const gen = scanLoadedRepository(syntheticRepo(['pkg-a', 'pkg-b']), { now: NOW, deps, persistentCache }, undefined);
  const events: ScanEvent[] = [];
  for (;;) {
    const r = await gen.next();
    if (r.done) return { events, summary: r.value as ScanSummary, stats };
    events.push(r.value);
  }
}

describe('package signals codec', () => {
  it('round-trips Dates through JSON and rejects malformed records', async () => {
    const { deps } = makeFakes({ pkgs: { x: { versions: ['1.0.0'] } } });
    void deps;
    const signals = {
      name: 'x',
      resolvedVersion: '1.0.0',
      deprecatedMessage: null,
      lastPublishAt: new Date('2024-01-02T03:04:05.000Z'),
      repoUrl: null,
      repoStatus: 'ok' as const,
      lastCommitAt: null,
      weeklyDownloads: 5,
      vulns: [],
      e18e: null,
      fetchedAt: new Date('2025-01-01T00:00:00.000Z'),
    };
    const encoded = JSON.parse(JSON.stringify(packageSignalsCodec.encode(signals))) as JsonValue;
    expect(packageSignalsCodec.decode(encoded)).toEqual(signals);
    expect(() => packageSignalsCodec.decode({ complete: false, signals: null })).toThrow();
    expect(() => packageSignalsCodec.decode({ complete: true, signals: { name: 'x' } })).toThrow();
    expect(() => packageSignalsCodec.decode('nope')).toThrow();
  });
  it('encodes scoped names in the key', () => {
    expect(packageSignalsCacheKey('@a/b', '1.0.0')).toBe('%40a%2Fb@1.0.0');
  });
});

describe('guarded persistent cache', () => {
  it('times out a hung operation and then fails fast', async () => {
    const hung: PersistentCache<JsonValue> = { get: () => new Promise(() => undefined), set: () => new Promise(() => undefined) };
    const g = createGuardedPersistentCache(hung, { timeoutMs: 20 });
    const t0 = Date.now();
    await expect(g.get('n', 'k', { now: NOW })).rejects.toThrow(/timed out/);
    expect(Date.now() - t0).toBeLessThan(500);
    const t1 = Date.now();
    await expect(g.set('n', 'k', 1, { now: NOW })).rejects.toThrow(/disabled/);
    expect(Date.now() - t1).toBeLessThan(15);
  });
  it('allows a longer first answer, then enforces the per-operation bound', async () => {
    let delay = 60;
    const slow: PersistentCache<JsonValue> = {
      get: () => new Promise((r) => setTimeout(() => r(null), delay)),
      set: async () => undefined,
    };
    const g = createGuardedPersistentCache(slow, { timeoutMs: 30, connectTimeoutMs: 200 });
    await expect(g.get('n', 'k', { now: NOW })).resolves.toBeNull();
    await expect(g.get('n', 'k', { now: NOW })).rejects.toThrow(/timed out/);
    delay = 0;
    await expect(g.get('n', 'k', { now: NOW })).rejects.toThrow(/disabled/);
  });
  it('trips after a rejection', async () => {
    let calls = 0;
    const bad: PersistentCache<JsonValue> = { get: async () => (calls++, Promise.reject(new Error('db down'))), set: async () => undefined };
    const g = createGuardedPersistentCache(bad);
    await expect(g.get('n', 'k', { now: NOW })).rejects.toThrow('db down');
    await expect(g.get('n', 'k', { now: NOW })).rejects.toThrow(/disabled/);
    expect(calls).toBe(1);
  });
});

describe('scanner with persistent cache', () => {
  it('writes complete records cold and serves them warm without source calls', async () => {
    const store = memoryStore();
    const cold = await run(store);
    expect([...store.rows.keys()].sort()).toEqual(['package-signals-v1|pkg-a@1.0.0', 'package-signals-v1|pkg-b@1.0.0']);
    expect(cold.stats.metadataCalls.length).toBeGreaterThan(0);
    const warm = await run(store);
    // Without a lockfile the range still needs npm metadata to resolve; the expensive lanes are skipped.
    expect(warm.stats.downloadsCalls).toHaveLength(0);
    expect(warm.stats.githubCalls).toHaveLength(0);
    expect(warm.stats.osvCalls).toHaveLength(0);
    expect(warm.events.map((e) => e.type)).toEqual(['result', 'result']);
  });
  it('a failing store never fails the scan and yields one warning per code', async () => {
    const bad: PersistentCache<JsonValue> = {
      get: async () => Promise.reject(new Error('postgres://user:pw@host/db')),
      set: async () => Promise.reject(new Error('boom')),
    };
    const r = await run(bad);
    expect(r.events).toHaveLength(2);
    expect(r.events.every((e) => e.type === 'result')).toBe(true);
    const codes = r.events.flatMap((e) => (e.type === 'result' ? e.warnings.map((w) => w.code) : []));
    expect(codes.filter((c) => c === 'persistent-cache-read-failed')).toHaveLength(1);
    expect(JSON.stringify(r.events)).not.toContain('postgres://');
  });
  it('does not write incomplete records', async () => {
    const store = memoryStore();
    const { deps } = makeFakes({ pkgs: { 'pkg-a': { versions: ['1.0.0'] } } });
    deps.fetchOsv = async (records) => new Map(records.map((x) => [`${x.name}@${x.version}`, { status: 'error' as const, message: 'osv down', retryable: true }]));
    deps.cache = new MemoryCache();
    const gen = scanLoadedRepository(syntheticRepo(['pkg-a']), { now: NOW, deps, persistentCache: store }, undefined);
    for (;;) if ((await gen.next()).done) break;
    expect(store.rows.size).toBe(0);
  });
});
