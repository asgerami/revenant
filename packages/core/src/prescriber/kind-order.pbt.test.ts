// Feature: prescriber, Property 3: Prescriptions are grouped by kind in the fixed order
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Prescription } from '../types.js';
import {
  eligibleSubjectArb,
  fakeFetcher,
  fetcherScenarioArb,
  subjectArb,
  type FetcherScenario,
  type Subject,
} from './arbitraries.js';
import { KIND_ORDER } from './assemble.js';
import { prescribe } from './index.js';
import { ELIGIBLE_STATES, planPrescriptions } from './plan.js';

/** 3+ distinct kinds occur in about 3% of runs, so 1000 runs keep the coverage floor stable. */
const NUM_RUNS = 1000;

type Kind = Prescription['kind'];

/** Literal copy of Requirement 6.1, so a change to the exported constant is caught. */
const EXPECTED_KIND_ORDER: readonly Kind[] = ['upgrade', 'removal', 'native', 'snippet', 'npm', 'fork'];
const DIRECT_KINDS: ReadonlySet<Kind> = new Set<Kind>(['removal', 'native', 'snippet']);

function rank(kind: Kind): number {
  const r = EXPECTED_KIND_ORDER.indexOf(kind);
  if (r < 0) throw new Error(`unknown prescription kind: ${kind}`);
  return r;
}

/** Reference stable grouping by kind, independent of the implementation's sort. */
function groupByKind<T extends { kind: Kind }>(items: readonly T[]): T[] {
  return EXPECTED_KIND_ORDER.flatMap((kind) => items.filter((item) => item.kind === kind));
}

const pairedArb = (subjects: fc.Arbitrary<Subject>): fc.Arbitrary<{ s: Subject; f: FetcherScenario }> =>
  subjects.chain((s) => fetcherScenarioArb(s.now).map((f) => ({ s, f })));

/** Mostly eligible subjects (the only ones with prescriptions), plus any state. */
const caseArb = fc.oneof(
  { weight: 4, arbitrary: pairedArb(eligibleSubjectArb) },
  { weight: 1, arbitrary: pairedArb(subjectArb) }
);

describe('Property 3: Prescriptions are grouped by kind in the fixed order', () => {
  it('exports KIND_ORDER equal to the order in Requirement 6.1', () => {
    expect([...KIND_ORDER]).toEqual(EXPECTED_KIND_ORDER);
  });

  /**
   * **Validates: Requirements 6.1, 6.2**
   *
   * Kinds are non-decreasing in upgrade, removal, native, snippet, npm, fork; at most
   * one upgrade, and it is first; a fork appears only as the sole prescription; and the
   * removal, native, and snippet prescriptions keep the planner's order within each kind
   * (the whole dependency-free subsequence equals the plan's `direct` list grouped stably
   * by kind).
   */
  it('orders prescriptions by kind and keeps planner order for dependency-free kinds', async () => {
    let total = 0;
    let eligible = 0;
    let threeOrMoreKinds = 0;
    let upgradeWithOthers = 0;
    let multipleDirectSameKind = 0;

    await fc.assert(
      fc.asyncProperty(caseArb, async ({ s, f }) => {
        total += 1;
        const { signals, now, index } = s;
        const result = await prescribe(signals, now, { index, fetcher: fakeFetcher(f) });
        const plan = planPrescriptions(signals, now, index);
        const kinds = result.prescriptions.map((p) => p.kind);

        if (ELIGIBLE_STATES.has(result.state)) eligible += 1;

        // Non-decreasing in the expected kind order (Requirement 6.1).
        for (let i = 1; i < kinds.length; i += 1) {
          expect(rank(kinds[i]!)).toBeGreaterThanOrEqual(rank(kinds[i - 1]!));
        }

        // At most one upgrade, and it comes first.
        const upgrades = kinds.filter((k) => k === 'upgrade').length;
        expect(upgrades).toBeLessThanOrEqual(1);
        if (upgrades === 1) expect(kinds[0]).toBe('upgrade');

        // A fork only as the sole prescription.
        if (kinds.includes('fork')) expect(kinds).toEqual(['fork']);

        // Planner order within removal, native, snippet (Requirement 6.2).
        const direct = result.prescriptions.filter((p) => DIRECT_KINDS.has(p.kind));
        for (const kind of DIRECT_KINDS) {
          expect(direct.filter((p) => p.kind === kind)).toEqual(
            plan.direct.filter((p) => p.kind === kind)
          );
        }
        expect(direct).toEqual(groupByKind(plan.direct));

        const distinct = new Set(kinds);
        if (distinct.size >= 3) threeOrMoreKinds += 1;
        if (upgrades === 1 && kinds.length > 1) upgradeWithOthers += 1;
        if ([...DIRECT_KINDS].some((k) => kinds.filter((x) => x === k).length >= 2)) {
          multipleDirectSameKind += 1;
        }
      }),
      { numRuns: NUM_RUNS }
    );

    console.info(
      `[kind-order coverage] runs=${total} eligible=${eligible} threeOrMoreKinds=${threeOrMoreKinds} ` +
        `upgradeWithOthers=${upgradeWithOthers} multipleDirectSameKind=${multipleDirectSameKind}`
    );
    expect(threeOrMoreKinds).toBeGreaterThanOrEqual(10);
    expect(upgradeWithOthers).toBeGreaterThanOrEqual(10);
  }, 15_000);
});
