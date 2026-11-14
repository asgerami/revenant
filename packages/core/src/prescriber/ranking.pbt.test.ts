// Feature: prescriber, Property 2: npm ranking is a strict total order
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isValidNpmName } from '../sources/e18e/parser.js';
import type {
  LifecycleState,
  NpmCandidateSource,
  NpmPrescription,
  PrescriptionResult,
  RemovalPrescription,
  UpgradePrescription,
} from '../types.js';
import { eligibleSubjectArb, fakeFetcher, fetcherScenarioArb } from './arbitraries.js';
import { assemblePrescriptions, compareNpmPrescriptions } from './assemble.js';
import { prescribe } from './index.js';
import type { NpmCandidate, PrescriptionPlan } from './plan.js';
import type { CandidateOutcome } from './resolve.js';

const NUM_RUNS = 300;

// ---------------------------------------------------------------------------
// Independent reference ranking (Requirements 6.3 to 6.5)
// ---------------------------------------------------------------------------

type Sign = -1 | 0 | 1;

function sign(n: number): Sign {
  return n < 0 ? -1 : n > 0 ? 1 : 0;
}

/** Ascending comparison by UTF-16 code unit, written without `<` on strings. */
function codeUnitCompare(a: string, b: string): Sign {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const d = a.charCodeAt(i) - b.charCodeAt(i);
    if (d !== 0) return sign(d);
  }
  return sign(a.length - b.length);
}

interface RankKey {
  score: number;
  weeklyDownloads: number | null;
  packageName: string;
}

/** Score descending, then downloads descending with null after every number, then name. */
function referenceCompare(a: RankKey, b: RankKey): Sign {
  if (a.score !== b.score) return a.score > b.score ? -1 : 1;
  const da = a.weeklyDownloads;
  const db = b.weeklyDownloads;
  if (da === null && db !== null) return 1;
  if (db === null && da !== null) return -1;
  if (da !== null && db !== null && da !== db) return da > db ? -1 : 1;
  return codeUnitCompare(a.packageName, b.packageName);
}

/** Insertion sort with the reference comparator (does not use Array.prototype.sort). */
function referenceSort<T>(items: readonly T[], key: (item: T) => RankKey): T[] {
  const out: T[] = [];
  for (const item of items) {
    let at = out.length;
    while (at > 0 && referenceCompare(key(out[at - 1] as T), key(item)) > 0) at -= 1;
    out.splice(at, 0, item);
  }
  return out;
}

function keyOf(p: NpmPrescription): RankKey {
  return { score: p.verdict.score, weeklyDownloads: p.weeklyDownloads, packageName: p.packageName };
}

// ---------------------------------------------------------------------------
// Generators with forced ties
// ---------------------------------------------------------------------------

/** Tiny pools so equal scores and equal downloads are common. */
const SCORE_POOL = [40, 70, 70, 100] as const;
const DOWNLOADS_POOL = [null, 0, 10, 10] as const;

/**
 * Names that differ only in case, punctuation, or a single character, plus
 * code points where UTF-16 code unit order differs from code point order
 * (U+FF21 sorts after the surrogate pair of U+1F600 by code unit).
 */
const COMPARATOR_NAME_POOL: readonly string[] = [
  'a',
  'A',
  'b',
  'B',
  'a-b',
  'a.b',
  'a_b',
  'a1',
  'ab',
  'aB',
  '@s/a',
  '@s/A',
  '\u00e9',
  '\uff21',
  '\u{1f600}',
];

/** Valid npm names only, for plans the assembler receives. */
const VALID_NAME_POOL: readonly string[] = [
  'a',
  'b',
  'a-b',
  'a.b',
  'a_b',
  'a1',
  'ab',
  'a--b',
  'a~b',
  '@s/a',
  '@s/a-b',
  '@t/a',
];

const SOURCES: readonly NpmCandidateSource[] = [
  'e18e-preferred',
  'e18e-native',
  'e18e-micro',
  'deprecation-message',
];

const scoreArb = fc.constantFrom(...SCORE_POOL);
const downloadsArb = fc.constantFrom(...DOWNLOADS_POOL);
const suggestableStateArb = fc.constantFrom<LifecycleState>('ALIVE', 'DORMANT', 'DYING');

const npmPrescriptionArb: fc.Arbitrary<NpmPrescription> = fc
  .record({
    source: fc.constantFrom(...SOURCES),
    packageName: fc.constantFrom(...COMPARATOR_NAME_POOL),
    version: fc.constantFrom('1.0.0', '2.3.4'),
    state: suggestableStateArb,
    score: scoreArb,
    weeklyDownloads: downloadsArb,
    docsUrl: fc.constantFrom(null, 'https://e18e.dev/docs/replacements/fetch'),
  })
  .map(
    (r): NpmPrescription => ({
      kind: 'npm',
      source: r.source,
      packageName: r.packageName,
      version: r.version,
      verdict: { state: r.state, score: r.score, reasons: [], epitaph: '' },
      weeklyDownloads: r.weeklyDownloads,
      docsUrl: r.docsUrl,
      reason: 'test',
    })
  );

/** A second prescription that copies score and downloads of the first half the time. */
const pairedArb: fc.Arbitrary<[NpmPrescription, NpmPrescription, NpmPrescription]> = fc
  .tuple(npmPrescriptionArb, npmPrescriptionArb, npmPrescriptionArb, fc.boolean(), fc.boolean())
  .map(([a, b, c, tieB, tieC]) => [
    a,
    tieB ? { ...b, verdict: { ...b.verdict, score: a.verdict.score }, weeklyDownloads: a.weeklyDownloads } : b,
    tieC ? { ...c, verdict: { ...c.verdict, score: a.verdict.score }, weeklyDownloads: a.weeklyDownloads } : c,
  ]);

// ---------------------------------------------------------------------------
// Assembled output helpers
// ---------------------------------------------------------------------------

function npmOf(result: PrescriptionResult): NpmPrescription[] {
  return result.prescriptions.filter((p): p is NpmPrescription => p.kind === 'npm');
}

/** Sorted by the comparator (strictly), contiguous, unique names, matches the reference sort. */
function expectRankedBlock(result: PrescriptionResult): NpmPrescription[] {
  const indices = result.prescriptions.flatMap((p, i) => (p.kind === 'npm' ? [i] : []));
  indices.forEach((index, i) => expect(index).toBe((indices[0] as number) + i));

  const npm = npmOf(result);
  for (let i = 1; i < npm.length; i += 1) {
    const a = npm[i - 1] as NpmPrescription;
    const b = npm[i] as NpmPrescription;
    expect(compareNpmPrescriptions(a, b)).toBeLessThan(0);
    expect(referenceCompare(keyOf(a), keyOf(b))).toBe(-1);
    expect(a.verdict.score).toBeGreaterThanOrEqual(b.verdict.score);
  }
  const names = npm.map((p) => p.packageName);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toEqual(referenceSort(npm, keyOf).map((p) => p.packageName));
  return npm;
}

type OutcomeSpec =
  | { kind: 'classified'; state: LifecycleState; score: number; weeklyDownloads: number | null }
  | { kind: 'not-found' }
  | { kind: 'lookup-failed' }
  | { kind: 'missing' };

const outcomeSpecArb: fc.Arbitrary<OutcomeSpec> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('classified' as const),
      state: fc.constantFrom<LifecycleState>('ALIVE', 'DORMANT', 'DYING', 'DEAD', 'ZOMBIE'),
      score: scoreArb,
      weeklyDownloads: downloadsArb,
    }),
  },
  { weight: 1, arbitrary: fc.constant<OutcomeSpec>({ kind: 'not-found' }) },
  { weight: 1, arbitrary: fc.constant<OutcomeSpec>({ kind: 'lookup-failed' }) },
  { weight: 1, arbitrary: fc.constant<OutcomeSpec>({ kind: 'missing' }) }
);

function toOutcome(name: string, spec: OutcomeSpec): CandidateOutcome | null {
  switch (spec.kind) {
    case 'classified':
      return {
        packageName: name,
        status: 'classified',
        version: '1.0.0',
        verdict: { state: spec.state, score: spec.score, reasons: [], epitaph: '' },
        weeklyDownloads: spec.weeklyDownloads,
      };
    case 'not-found':
      return { packageName: name, status: 'not-found' };
    case 'lookup-failed':
      return { packageName: name, status: 'lookup-failed', message: 'fetch failed' };
    case 'missing':
      return null;
  }
}

const UPGRADE: UpgradePrescription = {
  kind: 'upgrade',
  source: 'osv',
  toVersion: '4.17.21',
  fixes: ['GHSA-1'],
  unfixed: [],
  reason: 'Upgrade to 4.17.21 to fix 1 known vulnerability: GHSA-1.',
};

const REMOVAL: RemovalPrescription = {
  kind: 'removal',
  source: 'e18e-native',
  description: 'Not needed',
  docsUrl: null,
  reason: 'e18e (native) says x is no longer needed: Not needed',
};

interface AssemblyCase {
  plan: PrescriptionPlan;
  outcomes: CandidateOutcome[];
  /** Same plan with candidates permuted and some repeated; outcomes permuted and some repeated. */
  shuffledPlan: PrescriptionPlan;
  shuffledOutcomes: CandidateOutcome[];
  expected: RankKey[];
}

const assemblyCaseArb: fc.Arbitrary<AssemblyCase> = fc
  .record({
    state: fc.constantFrom<LifecycleState>('DEAD', 'ZOMBIE', 'DYING'),
    names: fc.uniqueArray(fc.constantFrom(...VALID_NAME_POOL), { maxLength: VALID_NAME_POOL.length }),
    withUpgrade: fc.boolean(),
    withRemoval: fc.boolean(),
  })
  .chain(({ state, names, withUpgrade, withRemoval }) =>
    fc
      .record({
        specs: fc.tuple(...names.map(() => outcomeSpecArb)),
        sources: fc.tuple(...names.map(() => fc.constantFrom(...SOURCES))),
        candidateOrder: fc.shuffledSubarray([...names.keys()], {
          minLength: names.length,
          maxLength: names.length,
        }),
        outcomeOrder: fc.shuffledSubarray([...names.keys()], {
          minLength: names.length,
          maxLength: names.length,
        }),
        candidateRepeats: fc.array(fc.nat(), { maxLength: 3 }),
        outcomeRepeats: fc.array(fc.nat(), { maxLength: 3 }),
      })
      .map(({ specs, sources, candidateOrder, outcomeOrder, candidateRepeats, outcomeRepeats }) => {
        const candidates: NpmCandidate[] = names.map((packageName, i) => ({
          packageName,
          source: sources[i] as NpmCandidateSource,
          docsUrl: null,
        }));
        const outcomeByIndex = names.map((name, i) => toOutcome(name, specs[i] as OutcomeSpec));
        const outcomes = outcomeByIndex.filter((o): o is CandidateOutcome => o !== null);

        const base: PrescriptionPlan = {
          packageName: 'subject',
          state,
          upgrade: withUpgrade && state === 'DYING' ? UPGRADE : null,
          direct: withRemoval ? [REMOVAL] : [],
          candidates,
        };

        const permutedCandidates = candidateOrder.map((i) => candidates[i] as NpmCandidate);
        const permutedOutcomes = outcomeOrder
          .map((i) => outcomeByIndex[i])
          .filter((o): o is CandidateOutcome => o !== undefined && o !== null);
        const repeat = <T>(items: T[], picks: number[]): T[] =>
          items.length === 0 ? items : [...items, ...picks.map((p) => items[p % items.length] as T)];

        const expected: RankKey[] = names.flatMap((packageName, i) => {
          const spec = specs[i] as OutcomeSpec;
          if (spec.kind !== 'classified' || spec.state === 'DEAD' || spec.state === 'ZOMBIE') return [];
          return [{ score: spec.score, weeklyDownloads: spec.weeklyDownloads, packageName }];
        });

        return {
          plan: base,
          outcomes,
          shuffledPlan: { ...base, candidates: repeat(permutedCandidates, candidateRepeats) },
          shuffledOutcomes: repeat(permutedOutcomes, outcomeRepeats),
          expected,
        };
      })
  );

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('Property 2: npm ranking is a strict total order', () => {
  it('uses valid npm names for assembled plans', () => {
    for (const name of VALID_NAME_POOL) expect(isValidNpmName(name)).toBe(true);
  });

  /**
   * **Validates: Requirements 6.3, 6.4, 6.5, 6.6**
   *
   * compareNpmPrescriptions agrees in sign with the reference ranking, is
   * reflexive, antisymmetric, and transitive, and returns 0 only for equal
   * package names.
   */
  it('compareNpmPrescriptions obeys the ranking and total order laws', () => {
    let scoreTies = 0;
    let fullTies = 0;
    let fullTiesNullDownloads = 0;

    fc.assert(
      fc.property(pairedArb, ([a, b, c]) => {
        const items = [a, b, c];
        for (const x of items) {
          expect(compareNpmPrescriptions(x, x)).toBe(0);
          for (const y of items) {
            const xy = sign(compareNpmPrescriptions(x, y));
            const yx = sign(compareNpmPrescriptions(y, x));
            expect(xy).toBe(referenceCompare(keyOf(x), keyOf(y)));
            expect(xy + yx).toBe(0); // antisymmetry
            if (xy === 0) expect(x.packageName).toBe(y.packageName);
            if (x.packageName !== y.packageName) expect(xy).not.toBe(0);
            for (const z of items) {
              if (compareNpmPrescriptions(x, y) <= 0 && compareNpmPrescriptions(y, z) <= 0) {
                expect(compareNpmPrescriptions(x, z)).toBeLessThanOrEqual(0);
              }
            }
          }
        }
        if (a.verdict.score === b.verdict.score) {
          scoreTies += 1;
          if (a.weeklyDownloads === b.weeklyDownloads) {
            fullTies += 1;
            if (a.weeklyDownloads === null) fullTiesNullDownloads += 1;
          }
        }
      }),
      { numRuns: NUM_RUNS }
    );

    expect(scoreTies).toBeGreaterThan(NUM_RUNS / 4);
    expect(fullTies).toBeGreaterThan(NUM_RUNS / 10);
    expect(fullTiesNullDownloads).toBeGreaterThan(0);
  });

  /**
   * **Validates: Requirements 6.3, 6.4, 6.5, 6.6**
   *
   * Sorting with compareNpmPrescriptions gives the reference order regardless
   * of the input order, for lists of distinct names.
   */
  it('sorting with the comparator matches the reference sort for any input order', () => {
    const listArb = fc
      .uniqueArray(npmPrescriptionArb, { selector: (p) => p.packageName, maxLength: 10 })
      .chain((list) =>
        fc
          .shuffledSubarray(list, { minLength: list.length, maxLength: list.length })
          .map((shuffled) => ({ list, shuffled }))
      );

    fc.assert(
      fc.property(listArb, ({ list, shuffled }) => {
        const expected = referenceSort(list, keyOf).map((p) => p.packageName);
        expect([...list].sort(compareNpmPrescriptions).map((p) => p.packageName)).toEqual(expected);
        expect([...shuffled].sort(compareNpmPrescriptions).map((p) => p.packageName)).toEqual(
          expected
        );
      }),
      { numRuns: NUM_RUNS }
    );
  });

  /**
   * **Validates: Requirements 6.3, 6.4, 6.5, 6.6**
   *
   * assemblePrescriptions returns the suggestable candidates as one contiguous
   * block in reference order with unique names, and the block does not depend
   * on the order (or repetition) of candidates and outcomes.
   */
  it('assemblePrescriptions ranks npm prescriptions independent of input order', () => {
    let multi = 0;

    fc.assert(
      fc.property(assemblyCaseArb, ({ plan, outcomes, shuffledPlan, shuffledOutcomes, expected }) => {
        const result = assemblePrescriptions(plan, outcomes);
        const npm = expectRankedBlock(result);
        expect(npm.map(keyOf)).toEqual(referenceSort(expected, (k) => k));
        if (npm.length >= 2) multi += 1;

        const shuffled = assemblePrescriptions(shuffledPlan, shuffledOutcomes);
        expectRankedBlock(shuffled);
        expect(npmOf(shuffled)).toEqual(npm);
      }),
      { numRuns: NUM_RUNS }
    );

    expect(multi).toBeGreaterThan(NUM_RUNS / 4);
  });

  /**
   * **Validates: Requirements 6.3, 6.4, 6.5, 6.6**
   *
   * End to end through prescribe with generated subjects and fetcher
   * scenarios: npm prescriptions are contiguous, strictly ranked, and unique.
   */
  it('prescribe returns a strictly ranked, contiguous, unique npm block', async () => {
    let withNpm = 0;

    await fc.assert(
      fc.asyncProperty(
        eligibleSubjectArb.chain((s) => fetcherScenarioArb(s.now).map((f) => ({ s, f }))),
        async ({ s, f }) => {
          const result = await prescribe(s.signals, s.now, {
            index: s.index,
            fetcher: fakeFetcher(f),
          });
          const npm = expectRankedBlock(result);
          if (npm.length >= 1) withNpm += 1;
        }
      ),
      { numRuns: NUM_RUNS }
    );

    expect(withNpm).toBeGreaterThan(0);
  });
});
