// Feature: prescriber, Property 4: Determinism and purity
import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import type { E18eIndex } from '../sources/e18e/parser.js';
import type { PackageSignals, PrescriptionResult } from '../types.js';
import {
  fakeFetcher,
  fetcherScenarioArb,
  subjectArb,
  type FetcherScenario,
  type Subject,
} from './arbitraries.js';
import {
  assemblePrescriptions,
  planPrescriptions,
  prescribe,
  resolveCandidates,
  type CandidateOutcome,
  type PrescriptionPlan,
} from './index.js';

const NUM_RUNS = 200;

const OriginalDate = globalThis.Date;

/**
 * A `Date` that throws on the two ways of reading the clock (`Date.now()` and
 * `new Date()` with no arguments) and otherwise behaves like `Date`. Calling it
 * without `new` throws a TypeError (class constructors cannot be called), which
 * also covers `Date()`, the third clock read. `instanceof` delegates to the real
 * `Date`, so values created before the stub (and by `structuredClone`) still pass
 * `instanceof Date` checks.
 */
class GuardedDate extends OriginalDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) throw new Error('impure: new Date() read the clock');
    super(...(args as [string | number | Date]));
  }

  static override now(): number {
    throw new Error('impure: Date.now() read the clock');
  }

  static [Symbol.hasInstance](value: unknown): boolean {
    return value instanceof OriginalDate;
  }
}

/** Runs `fn` with the clock and the network stubbed to throw, then restores both. */
async function withoutClockOrNetwork<T>(fn: () => Promise<T>): Promise<T> {
  const nowSpy = vi.spyOn(OriginalDate, 'now').mockImplementation(() => {
    throw new Error('impure: Date.now() read the clock');
  });
  const fetchStub = vi.fn(() => {
    throw new Error('impure: global fetch was called');
  });
  vi.stubGlobal('Date', GuardedDate);
  vi.stubGlobal('fetch', fetchStub);
  try {
    return await fn();
  } finally {
    vi.unstubAllGlobals();
    nowSpy.mockRestore();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Input {
  subject: Subject;
  scenario: FetcherScenario;
}

const inputArb: fc.Arbitrary<Input> = subjectArb.chain((subject) =>
  fetcherScenarioArb(subject.now).map((scenario) => ({ subject, scenario }))
);

interface Observed {
  first: PrescriptionResult;
  second: PrescriptionResult;
  fromClone: PrescriptionResult;
  firstCalls: readonly (readonly string[])[];
  secondCalls: readonly (readonly string[])[];
  planA: PrescriptionPlan;
  planB: PrescriptionPlan;
  outcomes: CandidateOutcome[];
  assembledA: PrescriptionResult;
  assembledB: PrescriptionResult;
  planSnapshot: PrescriptionPlan;
  outcomesSnapshot: CandidateOutcome[];
  planAfter: PrescriptionPlan;
  outcomesAfter: CandidateOutcome[];
}

async function observe(
  signals: PackageSignals,
  now: Date,
  index: E18eIndex,
  scenario: FetcherScenario
): Promise<Observed> {
  const cloneSignals = structuredClone(signals);
  const cloneNow = new OriginalDate(now.getTime());

  return withoutClockOrNetwork(async () => {
    const f1 = fakeFetcher(scenario);
    const f2 = fakeFetcher(scenario);
    const first = await prescribe(signals, now, { index, fetcher: f1 });
    const second = await prescribe(signals, now, { index, fetcher: f2 });
    const fromClone = await prescribe(cloneSignals, cloneNow, {
      index,
      fetcher: fakeFetcher(scenario),
    });

    // The pure stages on their own: same inputs give equal outputs, and
    // assemblePrescriptions leaves its inputs untouched.
    const planA = planPrescriptions(signals, now, index);
    const planB = planPrescriptions(signals, now, index);
    const outcomes =
      planA.candidates.length > 0
        ? await resolveCandidates(planA.candidates, fakeFetcher(scenario), now)
        : [];
    const planSnapshot = structuredClone(planA);
    const outcomesSnapshot = structuredClone(outcomes);
    const assembledA = assemblePrescriptions(planA, outcomes);
    const assembledB = assemblePrescriptions(planA, outcomes);

    return {
      first,
      second,
      fromClone,
      firstCalls: f1.calls,
      secondCalls: f2.calls,
      planA,
      planB,
      outcomes,
      assembledA,
      assembledB,
      planSnapshot,
      outcomesSnapshot,
      planAfter: planA,
      outcomesAfter: outcomes,
    };
  });
}

describe('Property 4: Determinism and purity', () => {
  /**
   * **Validates: Requirements 1.4, 11.1, 11.3, 11.4**
   *
   * For any subject signals, `now`, e18e index, and fixed Candidate_Fetcher
   * responses, two calls to `prescribe` return deeply equal results (also equal
   * to a call on cloned signals and a fresh `Date` with the same time), the
   * inputs are deeply equal to snapshots taken before the calls, the result
   * state equals `classify(signals, now).state`, and the calls succeed while
   * `Date.now`, zero-argument `new Date()`, and global `fetch` throw.
   */
  it('returns equal results for equal inputs without mutating them or reading the clock or network', async () => {
    let total = 0;
    let withCandidates = 0;
    let eligible = 0;

    await fc.assert(
      fc.asyncProperty(inputArb, async ({ subject, scenario }) => {
        const { signals, now, index } = subject;
        const signalsSnapshot = structuredClone(signals);
        const nowSnapshot = now.getTime();
        const indexSnapshot = structuredClone(index);
        const scenarioSnapshot = structuredClone(scenario);

        const o = await observe(signals, now, index, scenario);
        total += 1;

        expect(o.second).toStrictEqual(o.first);
        expect(o.fromClone).toStrictEqual(o.first);
        expect(o.secondCalls).toStrictEqual(o.firstCalls);

        expect(o.planB).toStrictEqual(o.planA);
        expect(o.assembledB).toStrictEqual(o.assembledA);
        expect(o.assembledA).toStrictEqual(o.first);
        expect(o.planAfter).toStrictEqual(o.planSnapshot);
        expect(o.outcomesAfter).toStrictEqual(o.outcomesSnapshot);

        expect(o.first.state).toBe(classify(signals, now).state);
        expect(o.first.packageName).toBe(signals.name);

        // Inputs are cloned again before comparing: some generated objects (for
        // example `e18e` in fetcher scenarios) have a null prototype, which
        // `structuredClone` normalizes. Cloning both sides compares values only.
        expect(structuredClone(signals)).toStrictEqual(signalsSnapshot);
        expect(now.getTime()).toBe(nowSnapshot);
        expect(structuredClone(index)).toStrictEqual(indexSnapshot);
        expect(structuredClone(scenario)).toStrictEqual(scenarioSnapshot);

        if (o.firstCalls.length > 0) withCandidates += 1;
        if (o.first.state === 'DEAD' || o.first.state === 'ZOMBIE' || o.first.state === 'DYING') {
          eligible += 1;
        }
      }),
      { numRuns: NUM_RUNS }
    );

    // The stubs were restored after the last run.
    expect(globalThis.Date).toBe(OriginalDate);
    expect(typeof Date.now()).toBe('number');

    // Both the healthy short-circuit and the candidate-resolution path ran.
    expect(eligible).toBeGreaterThan(0);
    expect(eligible).toBeLessThan(total);
    expect(withCandidates).toBeGreaterThan(0);
  });

  it('the guard actually catches clock and network reads', async () => {
    await expect(withoutClockOrNetwork(async () => Date.now())).rejects.toThrow(/Date\.now/);
    await expect(withoutClockOrNetwork(async () => new Date())).rejects.toThrow(/new Date/);
    await expect(
      withoutClockOrNetwork(async () => fetch('https://registry.npmjs.org/x'))
    ).rejects.toThrow(/fetch/);
    const fixed = await withoutClockOrNetwork(async () => new Date(0).toISOString());
    expect(fixed).toBe('1970-01-01T00:00:00.000Z');
    expect(globalThis.Date).toBe(OriginalDate);
  });
});
