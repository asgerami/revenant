import { describe, expect, it } from 'vitest';
import { scanRepository } from './scan.js';
import { ScanInputError } from './errors.js';
import { NOW, makeFakes, syntheticRepo, tick } from './testkit.arbitraries.js';
import { AccountingSet, AsyncQueue, buildSummary, emptySummaryState, reduceSummary, runPool } from './primitives.js';
import type { ScanEvent } from '../types.js';

describe('scanRepository', () => {
  it('loads local input via the injected loader', async () => {
    const { deps } = makeFakes({ pkgs: {} });
    const seen: string[] = [];
    const gen = scanRepository(
      { type: 'local', path: '/tmp/x' },
      {
        now: NOW,
        deps,
        loadLocalRepository: async (p) => {
          seen.push(p);
          return syntheticRepo(['a']);
        },
      }
    );
    let r = await gen.next();
    while (!r.done) r = await gen.next();
    expect(seen).toEqual(['/tmp/x']);
  });
  it('rejects a missing local path with ScanInputError', async () => {
    const gen = scanRepository({ type: 'local', path: '/tmp/revenant-definitely-missing-dir' });
    await expect(gen.next()).rejects.toBeInstanceOf(ScanInputError);
    await expect(
      scanRepository({ type: 'local', path: '/tmp/revenant-definitely-missing-dir' }).next()
    ).rejects.toMatchObject({ code: 'local-path-not-found' });
  });
  it('rejects invalid GitHub input', async () => {
    await expect(scanRepository({ type: 'github', repo: 'nope' }).next()).rejects.toMatchObject({
      code: 'invalid-github-repository',
    });
  });
  it('loads via GitHub with the token and returns the summary', async () => {
    const { deps } = makeFakes({ pkgs: {} });
    const seen: Array<{ token?: string }> = [];
    const gen = scanRepository(
      { type: 'github', repo: 'o/r' },
      {
        githubToken: 'tok',
        now: NOW,
        deps,
        loadGitHubRepository: async (_r, o) => {
          seen.push(o.token === undefined ? {} : { token: o.token });
          return syntheticRepo(['a']);
        },
      }
    );
    const events: ScanEvent[] = [];
    let r = await gen.next();
    while (!r.done) {
      events.push(r.value);
      r = await gen.next();
    }
    expect(seen).toEqual([{ token: 'tok' }]);
    expect(events).toHaveLength(1);
    expect(r.value.resultCount).toBe(1);
  });
  it('return() aborts the internal signal before delegating, interrupting a pending loader', async () => {
    let aborted = false;
    const gen = scanRepository(
      { type: 'github', repo: 'o/r' },
      {
        loadGitHubRepository: (_r, o) =>
          new Promise((_res, rej) => {
            o.signal?.addEventListener('abort', () => {
              aborted = true;
              rej(new Error('aborted'));
            });
          }),
      }
    );
    const pending = gen.next();
    await tick();
    const ret = gen.return(undefined as never);
    await expect(pending).rejects.toThrow('aborted');
    await ret;
    expect(aborted).toBe(true);
  });
  it('pre-aborted signal does no source work', async () => {
    const { deps, stats } = makeFakes({ pkgs: {} });
    const ac = new AbortController();
    ac.abort();
    let loads = 0;
    const gen = scanRepository(
      { type: 'github', repo: 'o/r' },
      { signal: ac.signal, deps, loadGitHubRepository: async () => (loads++, syntheticRepo(['a'])) }
    );
    await expect(gen.next()).rejects.toBeDefined();
    expect(loads).toBe(0);
    expect(stats.metadataCalls).toHaveLength(0);
  });
});

describe('primitives', () => {
  it('queue delivers, closes and fails', async () => {
    const q = new AsyncQueue<number>();
    q.push(1);
    q.close();
    expect(await q.next()).toEqual({ done: false, value: 1 });
    expect((await q.next()).done).toBe(true);
    const f = new AsyncQueue<number>();
    const p = f.next();
    f.fail(new Error('x'));
    await expect(p).rejects.toThrow('x');
  });
  it('accounting rejects duplicates', () => {
    const s = new AccountingSet();
    expect(s.claim('a')).toBe(true);
    expect(s.claim('a')).toBe(false);
  });
  it('pool honours its limit', async () => {
    let active = 0;
    let max = 0;
    await runPool([1, 2, 3, 4, 5, 6], 2, () => false, async () => {
      max = Math.max(max, ++active);
      await tick(1);
      active--;
    });
    expect(max).toBe(2);
  });
  it('summary reducer counts states and completeness', () => {
    const err = { type: 'error', dependency: { name: 'x' }, stage: 'npm', code: 'c', message: 'm', retryable: false } as ScanEvent;
    const s = buildSummary({
      input: { type: 'github', owner: 'o', repo: 'r' },
      evaluationTime: NOW,
      totalDependencies: 1,
      state: reduceSummary(emptySummaryState(), err),
      warnings: [],
    });
    expect(s).toMatchObject({ errorCount: 1, resultCount: 0, complete: false });
  });
});
