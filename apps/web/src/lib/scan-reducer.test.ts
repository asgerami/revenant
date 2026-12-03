import { describe, expect, it } from 'vitest';
import type { LifecycleState, ScanErrorEvent, ScanResultEvent, ScanSummary } from '@revenant/core';
import {
  averageScore,
  filterResults,
  initialScanState,
  liveCounts,
  parseRepoInput,
  scanReducer,
  sortResults,
  sortWorstFirst,
  type ScanState,
} from './scan-reducer';

function result(name: string, state: LifecycleState, score: number, downloads: number | null = null): ScanResultEvent {
  return {
    type: 'result',
    dependency: { name, range: '^1.0.0', resolvedVersion: '1.0.0', kind: 'prod' },
    signals: {
      name,
      resolvedVersion: '1.0.0',
      deprecatedMessage: null,
      lastPublishAt: null,
      repoUrl: null,
      repoStatus: 'ok',
      lastCommitAt: null,
      weeklyDownloads: downloads,
      vulns: [],
      e18e: null,
      fetchedAt: new Date('2025-01-01T00:00:00.000Z'),
    },
    verdict: { state, score, reasons: ['r'], epitaph: 'e' },
    prescriptions: { packageName: name, state, prescriptions: [], rejected: [], complete: true },
    warnings: [],
    complete: true,
  };
}

const err = (name: string): ScanErrorEvent => ({
  type: 'error',
  dependency: { name },
  stage: 'npm',
  code: 'timeout',
  message: 'slow',
  retryable: true,
});

const summary = (counts: Partial<Record<LifecycleState, number>>): ScanSummary => ({
  input: { type: 'github', owner: 'o', repo: 'r' },
  evaluationTime: new Date('2025-01-01T00:00:00.000Z'),
  totalDependencies: 2,
  resultCount: 2,
  errorCount: 0,
  stateCounts: { ALIVE: 0, DORMANT: 0, DYING: 0, DEAD: 0, ZOMBIE: 0, ...counts },
  warnings: [],
  complete: true,
});

const run = (...actions: Parameters<typeof scanReducer>[1][]): ScanState =>
  actions.reduce(scanReducer, initialScanState);

describe('scanReducer', () => {
  it('keeps stream order and moves to streaming', () => {
    const s = run(
      { type: 'open' },
      { type: 'event', event: result('b', 'DEAD', 10) },
      { type: 'event', event: err('a') }
    );
    expect(s.phase).toBe('streaming');
    expect(s.events.map((e) => e.dependency.name)).toEqual(['b', 'a']);
  });

  it('finishes on summary and prefers its counts', () => {
    const s = run(
      { type: 'event', event: result('a', 'ALIVE', 100) },
      { type: 'summary', summary: summary({ ALIVE: 5 }) }
    );
    expect(s.phase).toBe('done');
    expect(liveCounts(s).ALIVE).toBe(5);
  });

  it('computes live counts before the summary', () => {
    const s = run(
      { type: 'event', event: result('a', 'DEAD', 1) },
      { type: 'event', event: result('b', 'DEAD', 2) },
      { type: 'event', event: err('c') }
    );
    expect(liveCounts(s)).toMatchObject({ DEAD: 2, ALIVE: 0 });
  });

  it('fatal fails the scan and keeps received graves', () => {
    const s = run(
      { type: 'event', event: result('a', 'ALIVE', 90) },
      { type: 'fatal', fatal: { code: 'repo-not-found', message: 'nope' } }
    );
    expect(s.phase).toBe('failed');
    expect(s.fatal?.code).toBe('repo-not-found');
    expect(s.events).toHaveLength(1);
  });

  it('ignores the transport error that follows a clean close', () => {
    const s = run({ type: 'summary', summary: summary({}) }, { type: 'network-error', message: 'closed' });
    expect(s.phase).toBe('done');
    expect(s.networkError).toBeNull();
  });

  it('records a transport error mid-stream', () => {
    const s = run({ type: 'event', event: result('a', 'ALIVE', 90) }, { type: 'network-error', message: 'lost' });
    expect(s.phase).toBe('failed');
    expect(s.networkError).toBe('lost');
  });

  it('does not accept events after a terminal state', () => {
    const s = run({ type: 'summary', summary: summary({}) }, { type: 'event', event: result('a', 'ALIVE', 1) });
    expect(s.events).toHaveLength(0);
  });

  it('turns a malformed summary into a counted terminal failure', () => {
    const s = run(
      { type: 'malformed' },
      {
        type: 'fatal',
        fatal: { code: 'invalid-summary', message: 'The scanner sent an unreadable summary.' },
      }
    );
    expect(s.phase).toBe('failed');
    expect(s.malformedFrames).toBe(1);
    expect(s.fatal).toEqual({
      code: 'invalid-summary',
      message: 'The scanner sent an unreadable summary.',
    });
  });

  it('counts malformed frames and resets', () => {
    const s = run({ type: 'malformed' }, { type: 'malformed' });
    expect(s.malformedFrames).toBe(2);
    expect(scanReducer(s, { type: 'reset' })).toEqual(initialScanState);
  });
});

describe('sorting and scoring', () => {
  const rs = [
    result('a', 'ALIVE', 100),
    result('z', 'ZOMBIE', 20, 5_000_000),
    result('d2', 'DEAD', 30),
    result('d1', 'DEAD', 10, 10),
  ];

  it('sorts worst first without mutating input', () => {
    const copy = [...rs];
    expect(sortWorstFirst(rs).map((r) => r.dependency.name)).toEqual(['z', 'd1', 'd2', 'a']);
    expect(rs).toEqual(copy);
  });

  it('keeps unknown downloads last in both directions', () => {
    expect(sortResults(rs, 'downloads', 'desc').map((r) => r.dependency.name)).toEqual(['z', 'd1', 'a', 'd2']);
    expect(sortResults(rs, 'downloads', 'asc').map((r) => r.dependency.name)).toEqual(['d1', 'z', 'a', 'd2']);
    expect(sortResults(rs, 'name', 'asc').map((r) => r.dependency.name)).toEqual(['a', 'd1', 'd2', 'z']);
  });

  it('filters stable and at-risk results without mutating input', () => {
    const copy = [...rs];
    expect(filterResults(rs, 'at-risk').map((r) => r.dependency.name)).toEqual(['z', 'd2', 'd1']);
    expect(filterResults(rs, 'stable').map((r) => r.dependency.name)).toEqual(['a']);
    expect(filterResults(rs, 'all')).toEqual(rs);
    expect(rs).toEqual(copy);
  });

  it('averages scores rounding down', () => {
    expect(averageScore([])).toBeNull();
    expect(averageScore([result('a', 'ALIVE', 100), result('b', 'DEAD', 1)])).toBe(50);
  });
});

describe('parseRepoInput', () => {
  it.each([
    ['vercel/next.js', 'vercel', 'next.js'],
    ['https://github.com/expressjs/express', 'expressjs', 'express'],
    ['github.com/expressjs/express/tree/main', 'expressjs', 'express'],
    ['https://github.com/a/b.git', 'a', 'b'],
    ['  a/b  ', 'a', 'b'],
  ])('accepts %s', (input, owner, repo) => {
    expect(parseRepoInput(input)).toEqual({ owner, repo });
  });

  it.each(['', 'justone', 'a/', '/b', 'a b/c', 'https://gitlab.com/a/b', 'a/..'])('rejects %j', (input) => {
    expect(parseRepoInput(input)).toBeNull();
  });
});
