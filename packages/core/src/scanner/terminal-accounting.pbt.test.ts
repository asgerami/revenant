import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { namesArb, runFake, syntheticRepo } from './pbt-helpers.arbitraries.js';
import type { FakeConfig } from './testkit.arbitraries.js';

// Feature: scanner, Property 8: Exactly one terminal event per direct dependency
describe('Property 8: Exactly one terminal event per direct dependency', () => {
  it('every unique dependency (incl. prod/dev duplicates) ends in exactly one event', async () => {
    await fc.assert(
      fc.asyncProperty(
        namesArb(25),
        fc.array(fc.constantFrom('ok', 'notFound', 'npmError'), { minLength: 25, maxLength: 25 }),
        fc.nat(5),
        async (names, branches, dupCount) => {
          const pkgs: FakeConfig['pkgs'] = {};
          names.forEach((n, i) => {
            const b = branches[i];
            pkgs[n] = b === 'notFound' ? { notFound: true } : b === 'npmError' ? { npmError: true } : {};
          });
          const repo = syntheticRepo(names, { devNames: names.slice(0, dupCount) });
          const { events, summary } = await runFake(repo, { pkgs });
          expect(events.map((e) => e.dependency.name).sort()).toEqual([...names].sort());
          expect(summary.totalDependencies).toBe(names.length);
          expect(summary.resultCount + summary.errorCount).toBe(names.length);
          expect(summary.resultCount).toBe(events.filter((e) => e.type === 'result').length);
          expect(Object.values(summary.stateCounts).reduce((a, b) => a + b, 0)).toBe(summary.resultCount);
        }
      ),
      { numRuns: 100 }
    );
  });
});
