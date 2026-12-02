import { describe, expect, it } from 'vitest';
import type { ScanEvent, ScanSummary } from '../types.js';
import { scanLoadedRepository, type ScanOptions } from './engine.js';
import { ScanManifestError } from './errors.js';
import { FakeScheduler, NOW, loadFixtureRepo, makeFakes, syntheticRepo, tick, type FakeConfig } from './testkit.arbitraries.js';
import type { LoadedRepository } from '../types.js';

async function run(
  repo: LoadedRepository,
  config: FakeConfig,
  options: ScanOptions = {}
): Promise<{ events: ScanEvent[]; summary: ScanSummary; stats: ReturnType<typeof makeFakes>['stats'] }> {
  const { deps, stats } = makeFakes(config);
  const gen = scanLoadedRepository(repo, { now: NOW, ...options, deps }, undefined);
  const events: ScanEvent[] = [];
  for (;;) {
    const r = await gen.next();
    if (r.done) return { events, summary: r.value, stats };
    events.push(r.value);
  }
}

const mixedConfig: FakeConfig = {
  pkgs: {
    'alive-pkg': { versions: ['1.0.0', '1.2.0'] },
    'dep-both': { versions: ['1.0.3'] },
    'old-deprecated': { versions: ['1.0.0'], deprecated: { '1.0.0': 'use something else' } },
    'no-lock-pkg': { versions: ['2.0.0-beta.1', '2.1.0', '2.3.0'] },
    'gone-pkg': { notFound: true },
    '@scope/tool': { versions: ['3.1.0'] },
    'dev-only': { versions: ['4.0.0'] },
  },
};

describe('scanLoadedRepository over fixtures/repos/root-mixed', () => {
  it('emits exactly one terminal event per dependency with exact versions', async () => {
    const { events, summary } = await run(loadFixtureRepo('root-mixed'), mixedConfig);
    const names = events.map((e) => e.dependency.name).sort();
    expect(names).toEqual(['@scope/tool', 'alive-pkg', 'dep-both', 'dev-only', 'git-dep', 'gone-pkg', 'no-lock-pkg', 'old-deprecated']);
    const byName = new Map(events.map((e) => [e.dependency.name, e]));
    const version = (n: string) => {
      const e = byName.get(n);
      return e?.type === 'result' ? e.dependency.resolvedVersion : undefined;
    };
    expect(version('alive-pkg')).toBe('1.2.0');
    expect(version('dep-both')).toBe('1.0.3');
    expect(version('no-lock-pkg')).toBe('2.1.0');
    expect(version('@scope/tool')).toBe('3.1.0');
    const dep = byName.get('dep-both');
    expect(dep?.type === 'result' && dep.dependency.kind).toBe('prod');
    expect(byName.get('git-dep')).toMatchObject({ type: 'error', stage: 'version-resolution', code: 'unsupported-dependency-spec' });
    expect(byName.get('gone-pkg')).toMatchObject({ type: 'error', code: 'npm-package-not-found', stage: 'npm' });
    const dead = byName.get('old-deprecated');
    expect(dead?.type === 'result' && dead.verdict.state).toBe('DEAD');
    expect(summary).toMatchObject({ totalDependencies: 8, resultCount: 6, errorCount: 2, complete: false });
    expect(summary.stateCounts.DEAD).toBe(1);
    expect(summary.evaluationTime).toEqual(NOW);
  });

  it('does not re-fetch npm metadata and batches sources once per flush', async () => {
    const { stats } = await run(loadFixtureRepo('root-mixed'), mixedConfig);
    for (const n of new Set(stats.metadataCalls)) expect(stats.metadataCalls.filter((x) => x === n).length).toBe(1);
    expect(stats.osvCalls).toHaveLength(1);
    expect(stats.downloadsCalls).toHaveLength(1);
    expect(stats.githubCalls.every((c) => c <= 50)).toBe(true);
    expect(stats.latestCalls).not.toContain('git-dep');
  });

  it('uses one shared now for classify and prescribe', async () => {
    const { stats } = await run(loadFixtureRepo('root-mixed'), mixedConfig);
    expect(stats.classifyNow.length).toBe(6);
    for (const d of [...stats.classifyNow, ...stats.prescribeNow]) expect(d.getTime()).toBe(NOW.getTime());
  });

  it('reads the injected clock exactly once', async () => {
    let calls = 0;
    await run(loadFixtureRepo('root-mixed'), mixedConfig, { now: () => (calls++, NOW) });
    expect(calls).toBe(1);
  });
});

describe('engine progression and bounds', () => {
  it('a slow npm package does not block faster ones (flush on deadline)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { deps, scheduler } = makeFakes({ pkgs: { slow: { gate } } });
    const gen = scanLoadedRepository(syntheticRepo(['fast-a', 'fast-b', 'slow']), { now: NOW, deps }, undefined);
    const first = gen.next();
    await tick();
    expect(scheduler.pending).toBe(1);
    scheduler.advance(25);
    const r = await first;
    expect(r.done).toBe(false);
    expect((r.value as ScanEvent).dependency.name).not.toBe('slow');
    const second = await gen.next();
    expect((second.value as ScanEvent).dependency.name).not.toBe('slow');
    release();
    const third = await gen.next();
    expect((third.value as ScanEvent).dependency.name).toBe('slow');
    const end = await gen.next();
    expect(end.done).toBe(true);
  });

  it('deadline is not reset by later arrivals and honours flushIntervalMs', async () => {
    const ac = new AbortController();
    const { deps, scheduler } = makeFakes({ pkgs: { slow: { gate: new Promise(() => undefined) } } });
    const gen = scanLoadedRepository(syntheticRepo(['a', 'b', 'c', 'slow']), { now: NOW, deps, flushIntervalMs: 7, signal: ac.signal }, undefined);
    const p = gen.next();
    await tick();
    expect(scheduler.delays).toEqual([7]);
    scheduler.advance(6);
    expect(scheduler.pending).toBe(1);
    scheduler.advance(1);
    expect((await p).done).toBe(false);
    ac.abort();
    await gen.return(undefined as never);
  });

  it('bounds npm to 8, flushes at 50, GitHub <=50 per request, <=2 batches', async () => {
    const names = Array.from({ length: 120 }, (_, i) => `p${String(i).padStart(3, '0')}`);
    const { events, stats } = await run(syntheticRepo(names), { pkgs: {} });
    expect(events).toHaveLength(120);
    expect(stats.npmMax).toBeLessThanOrEqual(8);
    expect(stats.osvCalls.every((c) => c <= 50)).toBe(true);
    expect(stats.githubCalls.every((c) => c <= 50)).toBe(true);
    expect(stats.batchesMax).toBeLessThanOrEqual(2);
    expect(stats.osvCalls.reduce((a, b) => a + b, 0)).toBe(120);
  });

  it('cancellation: return() mid-scan stops scheduling new work', async () => {
    const names = Array.from({ length: 40 }, (_, i) => `q${String(i).padStart(2, '0')}`);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const pkgs: FakeConfig['pkgs'] = {};
    for (const n of names.slice(2)) pkgs[n] = { gate };
    const { deps, scheduler, stats } = makeFakes({ pkgs });
    const ac = new AbortController();
    const gen = scanLoadedRepository(syntheticRepo(names), { now: NOW, deps, npmConcurrency: 2, signal: ac.signal }, undefined);
    const first = gen.next();
    await tick();
    scheduler.advance(25);
    expect((await first).done).toBe(false);
    ac.abort();
    await gen.return(undefined as never);
    const after = stats.metadataCalls.length;
    release();
    await tick(30);
    expect(stats.metadataCalls.length).toBe(after);
    expect(after).toBeLessThan(names.length);
    expect(scheduler.pending).toBe(0);
  });
});

describe('degradation truthfulness', () => {
  const repo = () => syntheticRepo(['a', 'b']);
  it('GitHub failure is unknown + warning, never missing', async () => {
    const { events, summary } = await run(repo(), { pkgs: {}, githubFails: true });
    for (const e of events) {
      expect(e.type).toBe('result');
      if (e.type === 'result') {
        expect(e.signals.repoStatus).toBe('unknown');
        expect(e.complete).toBe(false);
        expect(e.warnings.some((w) => w.source === 'github')).toBe(true);
      }
    }
    expect(summary.complete).toBe(false);
  });
  it('authoritative GitHub not-found is missing and complete', async () => {
    const { events } = await run(repo(), { pkgs: {}, githubNotFound: new Set(['https://github.com/o/a']) });
    const a = events.find((e) => e.dependency.name === 'a');
    expect(a?.type === 'result' && a.signals.repoStatus).toBe('missing');
  });
  it('OSV failure => empty vulns, osv-unavailable, complete false', async () => {
    const { events } = await run(repo(), { pkgs: {}, osvFails: true });
    for (const e of events) {
      if (e.type !== 'result') throw new Error('expected result');
      expect(e.signals.vulns).toEqual([]);
      expect(e.complete).toBe(false);
      expect(e.warnings.map((w) => w.code)).toContain('osv-unavailable');
    }
  });
  it('downloads failure => null downloads + warning', async () => {
    const { events } = await run(repo(), { pkgs: {}, downloadsFail: true });
    for (const e of events) {
      if (e.type !== 'result') throw new Error('expected result');
      expect(e.signals.weeklyDownloads).toBeNull();
      expect(e.warnings.map((w) => w.code)).toContain('downloads-unavailable');
      expect(e.complete).toBe(false);
    }
  });
  it('prescribe throw => empty incomplete prescription + warning, verdict kept', async () => {
    const { events } = await run(repo(), { pkgs: {}, prescribeThrows: true });
    for (const e of events) {
      if (e.type !== 'result') throw new Error('expected result');
      expect(e.prescriptions).toMatchObject({ prescriptions: [], rejected: [], complete: false });
      expect(e.warnings.map((w) => w.code)).toContain('prescription-failed');
      expect(e.verdict.state).toBeDefined();
    }
  });
  it('degraded records are not cached; complete ones are', async () => {
    const bad = makeFakes({ pkgs: {}, osvFails: true });
    for await (const e of scanLoadedRepository(syntheticRepo(['a']), { now: NOW, deps: bad.deps }, undefined)) void e;
    expect(bad.deps.cache.size()).toBe(0);
    const good = makeFakes({ pkgs: {} });
    for await (const e of scanLoadedRepository(syntheticRepo(['a']), { now: NOW, deps: good.deps }, undefined)) void e;
    expect(good.deps.cache.size()).toBe(1);
    const metaBefore = good.stats.metadataCalls.length;
    const repo = loadFixtureRepo('root-mixed');
    void repo;
    expect(metaBefore).toBe(1);
  });
});

describe('repository-level behavior', () => {
  it('throws ScanManifestError for missing/bad package.json', async () => {
    const { deps } = makeFakes({ pkgs: {} });
    const bad: LoadedRepository = { identity: { type: 'github', owner: 'o', repo: 'r' }, files: new Map(), warnings: [] };
    await expect(scanLoadedRepository(bad, { deps }, undefined).next()).rejects.toBeInstanceOf(ScanManifestError);
    const bad2: LoadedRepository = { ...bad, files: new Map([['package.json', '{nope']]) };
    await expect(scanLoadedRepository(bad2, { deps }, undefined).next()).rejects.toBeInstanceOf(ScanManifestError);
  });
  it('manifest issues, workspace and multiple-lockfile warnings, lockfile fan-out', async () => {
    const pkg = JSON.stringify({ name: 'x', workspaces: ['a'], dependencies: { 'ok-pkg': '1.0.0', 'bad name!': '1.0.0' } });
    const repo: LoadedRepository = {
      identity: { type: 'github', owner: 'o', repo: 'r' },
      files: new Map([
        ['package.json', pkg],
        ['package-lock.json', '{not json'],
        ['yarn.lock', '# yarn lockfile v1\n'],
        ['pnpm-workspace.yaml', 'packages: []'],
      ]),
      warnings: [],
    };
    const { events, summary } = await run(repo, { pkgs: {} });
    expect(events).toHaveLength(2);
    expect(events.find((e) => e.dependency.name === 'bad name!')).toMatchObject({ stage: 'manifest' });
    expect(events.find((e) => e.dependency.name === 'ok-pkg')).toMatchObject({ stage: 'lockfile', code: 'malformed-lockfile' });
    const codes = summary.warnings.map((w) => w.code);
    expect(codes).toContain('workspace-deferred');
    expect(codes).toContain('multiple-lockfiles');
    expect(summary.errorCount).toBe(2);
  });
  it('Yarn Berry lockfile fans out an error to every dependency', async () => {
    const repo: LoadedRepository = {
      identity: { type: 'github', owner: 'o', repo: 'r' },
      files: new Map([
        ['package.json', JSON.stringify({ name: 'x', dependencies: { a: '1.0.0', b: '1.0.0' } })],
        ['yarn.lock', '__metadata:\n  version: 6\n'],
      ]),
      warnings: [],
    };
    const { events, stats } = await run(repo, { pkgs: {} });
    expect(events).toHaveLength(2);
    for (const e of events) expect(e).toMatchObject({ type: 'error', stage: 'lockfile', code: 'unsupported-yarn-berry' });
    expect(stats.metadataCalls).toHaveLength(0);
  });
  it('FakeScheduler fires only due timers', () => {
    const s = new FakeScheduler();
    let n = 0;
    s.setTimeout(() => n++, 10);
    s.advance(9);
    expect(n).toBe(0);
    s.advance(1);
    expect(n).toBe(1);
  });
});
