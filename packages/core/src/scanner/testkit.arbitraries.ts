// Test kit: fake sources, fake scheduler and repository helpers (excluded from dist).
import { readFileSync } from 'node:fs';
import { MemoryCache } from '../cache.js';
import type { LoadedRepository, PackageSignals, PrescriptionResult } from '../types.js';
import type { ScannerDeps } from './engine.js';
import type { Scheduler } from './primitives.js';
import type { NpmPackageMetadata } from '../sources/npm/fetcher.js';
import type { SourceOutcome } from '../sources/outcome.js';
import type { OSVVulnerability } from '../sources/osv/fetcher.js';
import type { GitHubRepoData } from '../sources/github/fetcher.js';

export const NOW = new Date('2025-01-01T00:00:00.000Z');

export class FakeScheduler implements Scheduler {
  time = 0;
  private seq = 0;
  readonly timers = new Map<number, { at: number; fn: () => void }>();
  readonly delays: number[] = [];
  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.delays.push(ms);
    this.timers.set(id, { at: this.time + ms, fn });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  advance(ms: number): void {
    this.time += ms;
    for (const [id, t] of [...this.timers]) {
      if (t.at <= this.time && this.timers.delete(id)) t.fn();
    }
  }
  get pending(): number {
    return this.timers.size;
  }
}

export const tick = async (n = 10): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};

export interface FakePkg {
  versions?: string[];
  deprecated?: Record<string, string>;
  notFound?: boolean;
  npmError?: boolean;
  noRepo?: boolean;
  /** Metadata resolves only when this promise does. */
  gate?: Promise<void>;
  downloads?: number;
}

export interface FakeConfig {
  pkgs: Record<string, FakePkg>;
  githubFails?: boolean;
  osvFails?: boolean;
  downloadsFail?: boolean;
  githubNotFound?: Set<string>;
  prescribeThrows?: boolean;
}

export function makeFakes(config: FakeConfig) {
  const scheduler = new FakeScheduler();
  const stats = {
    metadataCalls: [] as string[],
    latestCalls: [] as string[],
    npmInFlight: 0,
    npmMax: 0,
    githubCalls: [] as number[],
    osvCalls: [] as number[],
    downloadsCalls: [] as string[][],
    classifyNow: [] as Date[],
    prescribeNow: [] as Date[],
    batchesInFlight: 0,
    batchesMax: 0,
  };
  const pkg = (n: string): FakePkg => config.pkgs[n] ?? { versions: ['1.0.0'] };
  const deps: ScannerDeps = {
    scheduler,
    cache: new MemoryCache<PackageSignals>(),
    async fetchNpmMetadata(name) {
      stats.metadataCalls.push(name);
      stats.npmInFlight++;
      stats.npmMax = Math.max(stats.npmMax, stats.npmInFlight);
      try {
        const p = pkg(name);
        if (p.gate) await p.gate;
        else await Promise.resolve();
        if (p.notFound) return { status: 'not-found', message: `${name} not found` };
        if (p.npmError) return { status: 'error', message: 'registry down', retryable: true };
        const versions = p.versions ?? ['1.0.0'];
        const meta: NpmPackageMetadata = {
          name,
          'dist-tags': { latest: versions[versions.length - 1] as string },
          versions: Object.fromEntries(
            versions.map((v) => [v, p.deprecated?.[v] ? { deprecated: p.deprecated[v] as string } : {}])
          ),
          time: { modified: '2024-12-01T00:00:00.000Z' },
        };
        return { status: 'ok', value: meta };
      } finally {
        stats.npmInFlight--;
      }
    },
    async fetchNpmLatest(name) {
      stats.latestCalls.push(name);
      await Promise.resolve();
      const p = pkg(name);
      if (p.notFound) return { status: 'not-found', message: 'nf' };
      return {
        status: 'ok',
        value: {
          name,
          version: '1.0.0',
          ...(p.noRepo ? {} : { repository: { url: `git+https://github.com/o/${name.replace('@', '').replace('/', '-')}.git` } }),
        },
      };
    },
    async fetchDownloads(names) {
      stats.downloadsCalls.push([...names]);
      await Promise.resolve();
      if (config.downloadsFail) throw new Error('downloads down');
      return new Map(names.map((n) => [n, { status: 'ok', value: pkg(n).downloads ?? 1000 } as SourceOutcome<number>]));
    },
    async fetchGitHub(urls) {
      stats.githubCalls.push(urls.length);
      await Promise.resolve();
      if (config.githubFails) throw new Error('github down');
      return new Map(
        urls.map((u) => [
          u,
          (config.githubNotFound?.has(u)
            ? { status: 'not-found', message: 'nf' }
            : {
                status: 'ok',
                value: {
                  owner: 'o',
                  name: 'n',
                  isArchived: false,
                  isDisabled: false,
                  pushedAt: '2024-12-15T00:00:00.000Z',
                  latestRelease: null,
                } satisfies GitHubRepoData,
              }) as SourceOutcome<GitHubRepoData>,
        ])
      );
    },
    async fetchOsv(records) {
      stats.osvCalls.push(records.length);
      stats.batchesInFlight++;
      stats.batchesMax = Math.max(stats.batchesMax, stats.batchesInFlight);
      await Promise.resolve();
      stats.batchesInFlight--;
      if (config.osvFails) throw new Error('osv down');
      return new Map(
        records.map((r) => [`${r.name}@${r.version}`, { status: 'ok', value: [] } as SourceOutcome<OSVVulnerability[]>])
      );
    },
    classify(signals, now) {
      stats.classifyNow.push(now);
      return realClassify(signals, now);
    },
    async prescribe(signals, now) {
      stats.prescribeNow.push(now);
      if (config.prescribeThrows) throw new Error('boom');
      const r: PrescriptionResult = {
        packageName: signals.name,
        state: realClassify(signals, now).state,
        prescriptions: [],
        rejected: [],
        complete: true,
      };
      return r;
    },
    e18eIndex: { mappings: new Map() },
    candidateFetcher: { lookup: async () => new Map() },
  };
  return { deps, scheduler, stats };
}

import { classify as realClassify } from '../classifier/index.js';

export function loadFixtureRepo(dir: string): LoadedRepository {
  const root = new URL(`../../../../fixtures/repos/${dir}/`, import.meta.url);
  const files = new Map<'package.json' | 'package-lock.json', string>();
  files.set('package.json', readFileSync(new URL('package.json', root), 'utf8'));
  files.set('package-lock.json', readFileSync(new URL('package-lock.json', root), 'utf8'));
  return { identity: { type: 'github', owner: 'o', repo: dir }, files, warnings: [] };
}

export function syntheticRepo(
  names: string[],
  opts: { range?: string; devNames?: string[] } = {}
): LoadedRepository {
  const dependencies = Object.fromEntries(names.map((n) => [n, opts.range ?? '1.0.0']));
  const devDependencies = Object.fromEntries((opts.devNames ?? []).map((n) => [n, opts.range ?? '1.0.0']));
  return {
    identity: { type: 'github', owner: 'o', repo: 'synthetic' },
    files: new Map([['package.json', JSON.stringify({ name: 'x', dependencies, devDependencies })]]),
    warnings: [],
  };
}
