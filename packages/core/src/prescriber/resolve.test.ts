import { describe, it, expect } from 'vitest';
import { classify } from '../classifier/index.js';
import type { PackageSignals } from '../types.js';
import type { NpmCandidate } from './plan.js';
import {
  resolveCandidates,
  type CandidateFetcher,
  type CandidateLookup,
} from './resolve.js';

const NOW = new Date('2025-06-01T00:00:00Z');
const RECENT = new Date('2025-05-01T00:00:00Z');
const STALE = new Date('2020-01-01T00:00:00Z');

function signals(overrides: Partial<PackageSignals>): PackageSignals {
  return {
    name: 'some-package',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: RECENT,
    repoUrl: null,
    repoStatus: 'ok',
    lastCommitAt: RECENT,
    weeklyDownloads: 1_000,
    vulns: [],
    e18e: null,
    fetchedAt: NOW,
    ...overrides,
  };
}

function candidate(packageName: string): NpmCandidate {
  return { packageName, source: 'e18e-preferred', docsUrl: null };
}

/** A fetcher that answers from a fixed map and records every call. */
function mapFetcher(entries: [string, CandidateLookup][]) {
  const calls: string[][] = [];
  const fetcher: CandidateFetcher = {
    async lookup(names) {
      calls.push([...names]);
      return new Map(entries);
    },
  };
  return { fetcher, calls };
}

describe('resolveCandidates', () => {
  it('returns [] for an empty list without calling the fetcher', async () => {
    const { fetcher, calls } = mapFetcher([]);
    await expect(resolveCandidates([], fetcher, NOW)).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });

  it('calls lookup once with all names and keeps candidate order', async () => {
    const ky = signals({ name: 'ky', resolvedVersion: '1.8.1', weeklyDownloads: 3_000_000 });
    const { fetcher, calls } = mapFetcher([
      ['ky', { status: 'found', signals: ky }],
      ['ofetch', { status: 'not-found' }],
    ]);

    const outcomes = await resolveCandidates(
      [candidate('ofetch'), candidate('ky')],
      fetcher,
      NOW
    );

    expect(calls).toEqual([['ofetch', 'ky']]);
    expect(outcomes.map((o) => o.packageName)).toEqual(['ofetch', 'ky']);
  });

  it('classifies a found candidate and carries version and downloads', async () => {
    const dead = signals({
      name: 'old-lib',
      resolvedVersion: '2.3.4',
      repoStatus: 'archived',
      lastPublishAt: STALE,
      lastCommitAt: STALE,
      weeklyDownloads: null,
    });
    const { fetcher } = mapFetcher([['old-lib', { status: 'found', signals: dead }]]);

    const [outcome] = await resolveCandidates([candidate('old-lib')], fetcher, NOW);

    expect(outcome).toEqual({
      packageName: 'old-lib',
      status: 'classified',
      version: '2.3.4',
      verdict: classify(dead, NOW),
      weeklyDownloads: null,
    });
    expect(outcome?.status === 'classified' && outcome.verdict.state).toBe('DEAD');
  });

  it('classifies with the given now, not the clock', async () => {
    // Last activity 2023-01-01: ALIVE in mid-2023, DORMANT (over 730 days) in 2026.
    const activity = new Date('2023-01-01T00:00:00Z');
    const lib = signals({ name: 'lib', lastPublishAt: activity, lastCommitAt: activity });
    const { fetcher } = mapFetcher([['lib', { status: 'found', signals: lib }]]);

    const early = new Date('2023-06-01T00:00:00Z');
    const late = new Date('2026-01-01T00:00:00Z');
    const [atEarly] = await resolveCandidates([candidate('lib')], fetcher, early);
    const [atLate] = await resolveCandidates([candidate('lib')], fetcher, late);

    expect(atEarly?.status === 'classified' && atEarly.verdict).toEqual(classify(lib, early));
    expect(atLate?.status === 'classified' && atLate.verdict).toEqual(classify(lib, late));
    expect(atEarly?.status === 'classified' && atEarly.verdict.state).toBe('ALIVE');
    expect(atLate?.status === 'classified' && atLate.verdict.state).toBe('DORMANT');
  });

  it('maps not-found to not-found, distinct from lookup-failed', async () => {
    const { fetcher } = mapFetcher([['day.js', { status: 'not-found' }]]);
    const outcomes = await resolveCandidates([candidate('day.js')], fetcher, NOW);
    expect(outcomes).toEqual([{ packageName: 'day.js', status: 'not-found' }]);
  });

  it('maps an error entry to lookup-failed with its message', async () => {
    const { fetcher } = mapFetcher([['ky', { status: 'error', message: 'npm returned 503' }]]);
    const outcomes = await resolveCandidates([candidate('ky')], fetcher, NOW);
    expect(outcomes).toEqual([
      { packageName: 'ky', status: 'lookup-failed', message: 'npm returned 503' },
    ]);
  });

  it('maps a missing key to lookup-failed and keeps the other results', async () => {
    const { fetcher } = mapFetcher([['ky', { status: 'not-found' }]]);
    const outcomes = await resolveCandidates(
      [candidate('ky'), candidate('ofetch')],
      fetcher,
      NOW
    );
    expect(outcomes[0]).toEqual({ packageName: 'ky', status: 'not-found' });
    expect(outcomes[1]).toMatchObject({ packageName: 'ofetch', status: 'lookup-failed' });
    expect(outcomes[1]?.status === 'lookup-failed' && outcomes[1].message).toContain('ofetch');
  });

  it('turns a rejected lookup into lookup-failed for every candidate', async () => {
    const fetcher: CandidateFetcher = {
      lookup: () => Promise.reject(new Error('network down')),
    };
    const outcomes = await resolveCandidates([candidate('a'), candidate('b')], fetcher, NOW);
    expect(outcomes).toEqual([
      { packageName: 'a', status: 'lookup-failed', message: 'network down' },
      { packageName: 'b', status: 'lookup-failed', message: 'network down' },
    ]);
  });

  it('turns a synchronous throw from lookup into lookup-failed', async () => {
    const fetcher: CandidateFetcher = {
      lookup() {
        throw new Error('sync boom');
      },
    };
    const outcomes = await resolveCandidates([candidate('a')], fetcher, NOW);
    expect(outcomes).toEqual([
      { packageName: 'a', status: 'lookup-failed', message: 'sync boom' },
    ]);
  });

  it('uses String() for a thrown non-Error value', async () => {
    const fetcher: CandidateFetcher = {
      lookup() {
        throw 'plain string';
      },
    };
    const outcomes = await resolveCandidates([candidate('a')], fetcher, NOW);
    expect(outcomes).toEqual([
      { packageName: 'a', status: 'lookup-failed', message: 'plain string' },
    ]);
  });

  it('sends a duplicate name once and returns one outcome per candidate', async () => {
    const { fetcher, calls } = mapFetcher([['ky', { status: 'not-found' }]]);
    const outcomes = await resolveCandidates(
      [candidate('ky'), { ...candidate('ky'), source: 'deprecation-message' }],
      fetcher,
      NOW
    );
    expect(calls).toEqual([['ky']]);
    expect(outcomes).toEqual([
      { packageName: 'ky', status: 'not-found' },
      { packageName: 'ky', status: 'not-found' },
    ]);
  });

  it('leaves the candidate list unchanged', async () => {
    const list = Object.freeze([Object.freeze(candidate('ky'))]);
    const { fetcher } = mapFetcher([['ky', { status: 'not-found' }]]);
    await expect(resolveCandidates(list, fetcher, NOW)).resolves.toHaveLength(1);
    expect(list).toEqual([candidate('ky')]);
  });
});
