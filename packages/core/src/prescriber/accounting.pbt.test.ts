// Feature: prescriber, Property 7: Every candidate is accounted for exactly once
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import type { LifecycleState, NpmPrescription, RejectedCandidate } from '../types.js';
import {
  eligibleSubjectArb,
  fakeFetcher,
  fetcherScenarioArb,
  scenarioLookup,
  type FetcherScenario,
} from './arbitraries.js';
import { planPrescriptions, prescribe } from './index.js';

const NUM_RUNS = 500;

const UNSUGGESTIBLE: ReadonlySet<LifecycleState> = new Set(['DEAD', 'ZOMBIE']);

/** An eligible subject paired with a fetcher scenario classified at the subject's `now`. */
const caseArb = eligibleSubjectArb.chain((s) => fetcherScenarioArb(s.now).map((f) => ({ s, f })));

type Expected =
  | { kind: 'npm'; verdict: ReturnType<typeof classify>; version: string; weeklyDownloads: number | null }
  | { kind: 'rejected'; reason: RejectedCandidate['reason'] };

/** Independent oracle: what the scenario implies for one candidate name. */
function expectedOutcome(f: FetcherScenario, name: string, now: Date): Expected {
  if (f.mode === 'throw' || f.mode === 'reject') return { kind: 'rejected', reason: 'lookup-failed' };
  const lookup = scenarioLookup(f, name);
  switch (lookup.status) {
    case 'found': {
      const verdict = classify(lookup.signals, now);
      if (UNSUGGESTIBLE.has(verdict.state)) return { kind: 'rejected', reason: 'dead' };
      return {
        kind: 'npm',
        verdict,
        version: lookup.signals.resolvedVersion,
        weeklyDownloads: lookup.signals.weeklyDownloads,
      };
    }
    case 'not-found':
      return { kind: 'rejected', reason: 'not-on-npm' };
    case 'error':
    case 'missing':
      return { kind: 'rejected', reason: 'lookup-failed' };
  }
}

describe('Property 7: Every candidate is accounted for exactly once', () => {
  /**
   * **Validates: Requirements 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 11.2, 11.5**
   *
   * For any eligible subject and fetcher behavior (full map, partial map, `error`
   * entries, synchronous throw, rejected promise), `prescribe` resolves; the fetcher
   * is called once with exactly the plan's candidate names (zero times when there are
   * none); each candidate lands exactly once in npm prescriptions or `rejected`, with
   * the outcome the scenario implies; and `complete` reflects `lookup-failed`.
   */
  it('accounts for every planned candidate exactly once', async () => {
    let total = 0;
    let noCandidateRuns = 0;
    let multiCandidateRuns = 0;
    let npmTotal = 0;
    const reasonCounts: Record<RejectedCandidate['reason'], number> = {
      dead: 0,
      'not-on-npm': 0,
      'lookup-failed': 0,
    };
    const modeLookupFailedRuns = { throw: 0, reject: 0 };

    await fc.assert(
      fc.asyncProperty(caseArb, async ({ s, f }) => {
        total += 1;
        const candidates = planPrescriptions(s.signals, s.now, s.index).candidates;
        const names = candidates.map((c) => c.packageName);
        const fetcher = fakeFetcher(f);

        // Resolves even when the fetcher throws or rejects (11.5).
        const result = await prescribe(s.signals, s.now, { index: s.index, fetcher });

        // Fetcher call shape (5.1).
        if (names.length === 0) {
          noCandidateRuns += 1;
          expect(fetcher.calls).toHaveLength(0);
        } else {
          expect(fetcher.calls).toHaveLength(1);
          expect(fetcher.calls[0]).toEqual(names);
        }
        if (names.length >= 2) multiCandidateRuns += 1;

        const npm = result.prescriptions.filter((p): p is NpmPrescription => p.kind === 'npm');

        // Nothing appears that was not a candidate, and each candidate appears exactly once.
        const accounted = [...npm.map((p) => p.packageName), ...result.rejected.map((r) => r.packageName)];
        expect([...accounted].sort()).toEqual([...names].sort());

        for (const candidate of candidates) {
          const name = candidate.packageName;
          const expected = expectedOutcome(f, name, s.now);
          const asNpm = npm.filter((p) => p.packageName === name);
          const asRejected = result.rejected.filter((r) => r.packageName === name);
          if (expected.kind === 'npm') {
            // 5.2, 5.8, 11.2: classified with the same `now`.
            expect(asRejected).toHaveLength(0);
            expect(asNpm).toHaveLength(1);
            const p = asNpm[0]!;
            expect(p.verdict).toEqual(expected.verdict);
            expect(p.version).toBe(expected.version);
            expect(p.weeklyDownloads).toBe(expected.weeklyDownloads);
            expect(p.source).toBe(candidate.source);
            expect(p.docsUrl).toBe(candidate.docsUrl);
            npmTotal += 1;
          } else {
            // 5.3, 5.4, 5.5.
            expect(asNpm).toHaveLength(0);
            expect(asRejected).toHaveLength(1);
            expect(asRejected[0]!.reason).toBe(expected.reason);
            expect(asRejected[0]!.source).toBe(candidate.source);
            reasonCounts[expected.reason] += 1;
            if (expected.reason === 'lookup-failed' && f.mode !== 'map') {
              modeLookupFailedRuns[f.mode] += 1;
            }
          }
        }

        // 5.6, 5.7.
        expect(result.complete).toBe(!result.rejected.some((r) => r.reason === 'lookup-failed'));
      }),
      { numRuns: NUM_RUNS }
    );

    console.info(
      `[accounting] runs=${total} noCandidateRuns=${noCandidateRuns} ` +
        `multiCandidateRuns=${multiCandidateRuns} npm=${npmTotal} ` +
        `dead=${reasonCounts.dead} notOnNpm=${reasonCounts['not-on-npm']} ` +
        `lookupFailed=${reasonCounts['lookup-failed']} ` +
        `throwRejections=${modeLookupFailedRuns.throw} rejectRejections=${modeLookupFailedRuns.reject}`
    );

    // Every outcome path is exercised, not just vacuously.
    expect(reasonCounts.dead).toBeGreaterThanOrEqual(20);
    expect(reasonCounts['not-on-npm']).toBeGreaterThanOrEqual(20);
    expect(reasonCounts['lookup-failed']).toBeGreaterThanOrEqual(20);
    expect(npmTotal).toBeGreaterThanOrEqual(20);
    expect(multiCandidateRuns).toBeGreaterThanOrEqual(20);
    expect(noCandidateRuns).toBeGreaterThanOrEqual(1);
    expect(modeLookupFailedRuns.throw).toBeGreaterThanOrEqual(1);
    expect(modeLookupFailedRuns.reject).toBeGreaterThanOrEqual(1);
  });
});
