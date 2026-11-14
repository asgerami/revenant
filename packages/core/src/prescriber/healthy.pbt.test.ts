// Feature: prescriber, Property 5: Healthy packages get no prescriptions and no lookups
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import {
  fakeFetcher,
  fetcherScenarioArb,
  fixedVersionKind,
  healthySubjectArb,
  type FetcherMode,
} from './arbitraries.js';
import { prescribe } from './index.js';

const NUM_RUNS = 300;

/** A healthy subject paired with a fetcher scenario classified at the subject's `now`. */
const healthyCaseArb = healthySubjectArb.chain((s) =>
  fetcherScenarioArb(s.now).map((scenario) => ({ s, scenario }))
);

describe('Property 5: Healthy packages get no prescriptions and no lookups', () => {
  /**
   * **Validates: Requirements 1.2, 1.3**
   *
   * For any subject that classifies as ALIVE or DORMANT, and any e18e index
   * (including one that maps the subject), prescribe returns no prescriptions,
   * no rejected candidates, complete: true, and never calls the Candidate_Fetcher,
   * whatever the fetcher would have answered (map, throw, or reject).
   */
  it('returns an empty, complete result without calling the fetcher', async () => {
    let total = 0;
    let withE18e = 0;
    let withE18eReplacements = 0;
    let withParseableFix = 0;
    const modes: Record<FetcherMode, number> = { map: 0, throw: 0, reject: 0 };

    await fc.assert(
      fc.asyncProperty(healthyCaseArb, async ({ s, scenario }) => {
        const { signals, now, index } = s;
        total += 1;
        modes[scenario.mode] += 1;
        if (signals.e18e !== null) withE18e += 1;
        if (signals.e18e !== null && signals.e18e.replacements.length > 0) {
          withE18eReplacements += 1;
        }
        if (signals.vulns.some((v) => fixedVersionKind(v) === 'parseable')) withParseableFix += 1;

        // Independent cross-check that the generator only produces healthy subjects.
        const state = classify(signals, now).state;
        expect(['ALIVE', 'DORMANT']).toContain(state);

        const fetcher = fakeFetcher(scenario);
        const result = await prescribe(signals, now, { index, fetcher });

        expect(result.packageName).toBe(signals.name);
        expect(result.state).toBe(state);
        expect(result.prescriptions).toEqual([]);
        expect(result.rejected).toEqual([]);
        expect(result.complete).toBe(true);
        expect(fetcher.calls).toEqual([]);
      }),
      { numRuns: NUM_RUNS }
    );

    // Healthy subjects often carry something a buggy prescriber could act on:
    // an e18e mapping with resolved replacements, or a parseable fixed version.
    expect(withE18e / total).toBeGreaterThanOrEqual(0.4);
    expect(withE18eReplacements / total).toBeGreaterThanOrEqual(0.25);
    // Only ALIVE subjects can carry vulnerabilities (DORMANT has none), so this share
    // is smaller; about 15% is typical, and 7% leaves room for seed variance.
    expect(withParseableFix / total).toBeGreaterThanOrEqual(0.07);
    // Every fetcher mode is exercised, including the failing ones.
    expect(modes.map).toBeGreaterThan(0);
    expect(modes.throw).toBeGreaterThan(0);
    expect(modes.reject).toBeGreaterThan(0);

    console.info(
      `[Property 5] runs=${total} e18e=${withE18e} e18eWithReplacements=${withE18eReplacements} ` +
        `parseableFix=${withParseableFix} modes=${JSON.stringify(modes)}`
    );
  });
});
