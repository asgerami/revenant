// Feature: prescriber, Property 1: No DEAD or ZOMBIE suggestion
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import type { LifecycleState } from '../types.js';
import { eligibleSubjectArb, fakeFetcher, fetcherScenarioArb, scenarioLookup } from './arbitraries.js';
import { prescribe } from './index.js';

/**
 * Many eligible subjects plan no npm candidates (no `documented` e18e entry and no
 * usable deprecation notice), and throw/reject/error scenarios reject everything as
 * `lookup-failed`. Measured over 300 runs: about 13% of runs reject a DEAD/ZOMBIE
 * candidate, 13% keep an npm prescription, and 4% do both. 1000 runs keep the
 * coverage floors below well above zero (each sits more than 4 standard deviations
 * under its expected count).
 */
const NUM_RUNS = 1000;

const SUGGESTIBLE: ReadonlySet<LifecycleState> = new Set(['ALIVE', 'DORMANT', 'DYING']);
const UNSUGGESTIBLE: ReadonlySet<LifecycleState> = new Set(['DEAD', 'ZOMBIE']);

/** An eligible subject paired with a fetcher scenario classified at the subject's `now`. */
const caseArb = eligibleSubjectArb.chain((s) => fetcherScenarioArb(s.now).map((f) => ({ s, f })));

describe('Property 1: No DEAD or ZOMBIE suggestion', () => {
  /**
   * **Validates: Requirements 5.3, 5.8**
   *
   * Every npm prescription names a candidate that was looked up, answered `found`,
   * and classifies (at the same `now`) as ALIVE, DORMANT, or DYING. Every looked-up
   * candidate that was `found` and classifies as DEAD or ZOMBIE is rejected with
   * reason `dead` and never suggested.
   */
  it('never suggests a candidate that classifies DEAD or ZOMBIE', async () => {
    let total = 0;
    let runsWithDeadRejected = 0;
    let runsWithNpmSurvivor = 0;
    let runsWithBoth = 0;
    let deadRejectedTotal = 0;

    await fc.assert(
      fc.asyncProperty(caseArb, async ({ s, f }) => {
        total += 1;
        const fetcher = fakeFetcher(f);
        const result = await prescribe(s.signals, s.now, { index: s.index, fetcher });

        const lookedUp = new Set(fetcher.calls.flat());

        // Oracle: classify each looked-up `found` candidate ourselves.
        const oracle = new Map<string, LifecycleState>();
        if (f.mode === 'map') {
          for (const name of lookedUp) {
            const lookup = scenarioLookup(f, name);
            if (lookup.status === 'found') oracle.set(name, classify(lookup.signals, s.now).state);
          }
        }

        // Every npm prescription was found and is suggestible.
        const npm = result.prescriptions.filter((p) => p.kind === 'npm');
        for (const p of npm) {
          expect(lookedUp.has(p.packageName)).toBe(true);
          const expected = oracle.get(p.packageName);
          expect(expected).toBeDefined();
          expect(SUGGESTIBLE.has(p.verdict.state)).toBe(true);
          expect(p.verdict.state).toBe(expected);
        }

        // Every found DEAD/ZOMBIE candidate is rejected as `dead` and not suggested.
        const npmNames = new Set(npm.map((p) => p.packageName));
        let deadHere = 0;
        for (const [name, state] of oracle) {
          if (!UNSUGGESTIBLE.has(state)) continue;
          deadHere += 1;
          expect(npmNames.has(name)).toBe(false);
          const rejections = result.rejected.filter((r) => r.packageName === name);
          expect(rejections).toHaveLength(1);
          expect(rejections[0]!.reason).toBe('dead');
        }

        if (deadHere > 0) runsWithDeadRejected += 1;
        if (npm.length > 0) runsWithNpmSurvivor += 1;
        if (deadHere > 0 && npm.length > 0) runsWithBoth += 1;
        deadRejectedTotal += deadHere;
      }),
      { numRuns: NUM_RUNS }
    );

    console.info(
      `[never-dead] runs=${total} deadRejectedRuns=${runsWithDeadRejected} ` +
        `npmSurvivorRuns=${runsWithNpmSurvivor} bothRuns=${runsWithBoth} ` +
        `deadRejectedTotal=${deadRejectedTotal}`
    );

    // Both sides of the property are exercised often, not just vacuously.
    expect(runsWithDeadRejected).toBeGreaterThanOrEqual(80);
    expect(runsWithNpmSurvivor).toBeGreaterThanOrEqual(80);
    expect(runsWithBoth).toBeGreaterThanOrEqual(15);
  }, 15_000);
});
