// Feature: prescriber, Property 6: Eligible packages always get a prescription
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import type { ForkPrescription } from '../types.js';
import { eligibleSubjectArb, fakeFetcher, fetcherScenarioArb } from './arbitraries.js';
import { prescribe } from './index.js';
import { ELIGIBLE_STATES } from './plan.js';

const NUM_RUNS = 300;

/** An eligible subject paired with a fetcher scenario classified at the subject's `now`. */
const eligibleCaseArb = eligibleSubjectArb.chain((s) =>
  fetcherScenarioArb(s.now).map((f) => ({ s, f }))
);

const FORK_MESSAGES: Record<ForkPrescription['cause'], ForkPrescription['message']> = {
  'none-found': 'No known replacement yet',
  'lookup-failed': 'Replacement candidates could not be checked',
};

describe('Property 6: Eligible packages always get a prescription', () => {
  /**
   * **Validates: Requirements 1.1, 7.1, 7.2, 7.4, 13.3**
   *
   * For any subject that classifies as DEAD, ZOMBIE, or DYING, any e18e index, and
   * any Candidate_Fetcher behavior (including throwing or rejecting), prescribe
   * returns at least one prescription; a fork is present exactly when it is the only
   * prescription; its cause is `lookup-failed` exactly when some rejection has reason
   * `lookup-failed`; and every prescription has a non-empty reason.
   */
  it('returns at least one prescription, with the fork only as the last resort', async () => {
    let total = 0;
    let forkNoneFound = 0;
    let forkLookupFailed = 0;
    let nonFork = 0;

    await fc.assert(
      fc.asyncProperty(eligibleCaseArb, async ({ s, f }) => {
        const { signals, now, index } = s;
        total += 1;

        // Independent cross-check of the subject's state.
        const state = classify(signals, now).state;
        expect(ELIGIBLE_STATES.has(state)).toBe(true);

        const result = await prescribe(signals, now, { index, fetcher: fakeFetcher(f) });

        expect(result.packageName).toBe(signals.name);
        expect(result.state).toBe(state);
        expect(result.prescriptions.length).toBeGreaterThanOrEqual(1);

        // Requirement 13.3: every prescription carries a non-empty reason.
        for (const p of result.prescriptions) {
          expect(typeof p.reason).toBe('string');
          expect(p.reason.trim().length).toBeGreaterThan(0);
        }

        const anyLookupFailed = result.rejected.some((r) => r.reason === 'lookup-failed');
        expect(result.complete).toBe(!anyLookupFailed);

        const forks = result.prescriptions.filter(
          (p): p is ForkPrescription => p.kind === 'fork'
        );

        if (forks.length === 0) {
          // Requirement 7.4: a non-fork prescription remains, so no fork.
          nonFork += 1;
          return;
        }

        // Requirements 7.1, 7.2: the fork appears only when it is the only prescription.
        expect(result.prescriptions).toHaveLength(1);
        const fork = forks[0] as ForkPrescription;
        const expectedCause: ForkPrescription['cause'] = anyLookupFailed
          ? 'lookup-failed'
          : 'none-found';
        expect(fork.cause).toBe(expectedCause);
        expect(fork.message).toBe(FORK_MESSAGES[expectedCause]);
        expect(fork.source).toBe('fallback');
        // The reason names the package and the fork-and-patch path.
        expect(fork.reason).toContain(`Fork ${signals.name}`);
        expect(fork.reason).toContain('apply the fix in your fork');
        expect(fork.reason).toContain('depend on the fork');

        if (expectedCause === 'lookup-failed') forkLookupFailed += 1;
        else forkNoneFound += 1;
      }),
      { numRuns: NUM_RUNS }
    );

    // Every branch of the property is exercised.
    expect(forkNoneFound).toBeGreaterThan(0);
    expect(forkLookupFailed).toBeGreaterThan(0);
    expect(nonFork).toBeGreaterThan(0);

    console.info(
      `[Property 6] runs=${total} forkNoneFound=${forkNoneFound} ` +
        `forkLookupFailed=${forkLookupFailed} nonFork=${nonFork}`
    );
  });
});
