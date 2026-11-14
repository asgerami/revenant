// Feature: prescriber, Property 15: SemVer precedence is a total order that ignores build metadata
//
// For any generated versions a, b, c: compareSemver(a, a) === 0;
// compareSemver(a, b) === -compareSemver(b, a); if compareSemver(a, b) <= 0 and
// compareSemver(b, c) <= 0 then compareSemver(a, c) <= 0; changing only `build` does not
// change any comparison result; and a version with a non-empty prerelease compares lower
// than the same major.minor.patch without one.
//
// **Validates: Requirements 12.5**
//
// Independent random versions almost never compare equal or differ only in prerelease, so
// most cases are derived: b is a perturbation of a and c a perturbation of b (bump or lower
// one core part, append, truncate, replace, or nudge prerelease identifiers, clear the
// prerelease, or change only the build). A small-pool generator adds collisions between
// unrelated versions. Coverage counters check that all three orderings were exercised.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareSemver, type SemVer } from './semver.js';
import { buildArb, prereleaseIdentifierArb, semverArb } from './semver.arbitraries.js';

const NUM_RUNS = 300;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const ALPHANUMERICS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-'.split('');

type Identifier = string | number;
type CoreKey = 'major' | 'minor' | 'patch';

type Perturbation =
  | { kind: 'core'; key: CoreKey; delta: number; resetPrerelease: boolean }
  | { kind: 'pre-append'; id: Identifier }
  | { kind: 'pre-truncate'; keep: number }
  | { kind: 'pre-replace'; index: number; id: Identifier }
  | { kind: 'pre-nudge'; index: number; delta: -1 | 1; char: string }
  | { kind: 'pre-clear' }
  | { kind: 'build'; build: string[] };

/** Identifiers from a small pool collide often; the shared generator covers the rest. */
const identifierArb: fc.Arbitrary<Identifier> = fc.oneof(
  fc.constantFrom<Identifier>(0, 1, 2, 'a', 'b', 'alpha', 'beta', 'rc', '-'),
  prereleaseIdentifierArb
);

const perturbationArb: fc.Arbitrary<Perturbation> = fc.oneof(
  fc.record({
    kind: fc.constant('core' as const),
    key: fc.constantFrom<CoreKey>('major', 'minor', 'patch'),
    delta: fc.constantFrom(-1, 1, 2),
    resetPrerelease: fc.boolean(),
  }),
  fc.record({ kind: fc.constant('pre-append' as const), id: identifierArb }),
  fc.record({ kind: fc.constant('pre-truncate' as const), keep: fc.nat({ max: 4 }) }),
  fc.record({ kind: fc.constant('pre-replace' as const), index: fc.nat(), id: identifierArb }),
  fc.record({
    kind: fc.constant('pre-nudge' as const),
    index: fc.nat(),
    delta: fc.constantFrom<-1 | 1>(-1, 1),
    char: fc.constantFrom(...ALPHANUMERICS),
  }),
  fc.record({ kind: fc.constant('pre-clear' as const) }),
  fc.record({ kind: fc.constant('build' as const), build: buildArb })
);

function clone(v: SemVer): SemVer {
  return { ...v, prerelease: [...v.prerelease], build: [...v.build] };
}

function clamp(n: number): number {
  return Math.min(MAX_SAFE, Math.max(0, n));
}

/** Applies one perturbation; the result is always a value parseSemver can return. */
function perturb(version: SemVer, p: Perturbation): SemVer {
  const v = clone(version);
  const pre = v.prerelease;
  switch (p.kind) {
    case 'core':
      v[p.key] = clamp(v[p.key] + p.delta);
      if (p.resetPrerelease) v.prerelease = [];
      return v;
    case 'pre-append':
      pre.push(p.id);
      return v;
    case 'pre-truncate':
      v.prerelease = pre.slice(0, Math.min(p.keep, pre.length));
      return v;
    case 'pre-replace':
      if (pre.length === 0) pre.push(p.id);
      else pre[p.index % pre.length] = p.id;
      return v;
    case 'pre-nudge': {
      if (pre.length === 0) return v;
      const i = p.index % pre.length;
      const id = pre[i] as Identifier;
      // Numbers move by one; alphanumerics grow by one character (and stay alphanumeric).
      pre[i] = typeof id === 'number' ? clamp(id + p.delta) : id + p.char;
      return v;
    }
    case 'pre-clear':
      v.prerelease = [];
      return v;
    case 'build':
      v.build = [...p.build];
      return v;
  }
}

function perturbAll(version: SemVer, ps: readonly Perturbation[]): SemVer {
  return ps.reduce(perturb, version);
}

const perturbationsArb = fc.array(perturbationArb, { maxLength: 3 });

/** Versions over tiny pools, so unrelated draws are often equal or close. */
const smallSemverArb: fc.Arbitrary<SemVer> = fc.record(
  {
    major: fc.integer({ min: 0, max: 2 }),
    minor: fc.integer({ min: 0, max: 2 }),
    patch: fc.integer({ min: 0, max: 2 }),
    prerelease: fc.array(fc.constantFrom<Identifier>(0, 1, 'a', 'b'), { maxLength: 2 }),
    build: fc.array(fc.constantFrom('1', 'x', '007'), { maxLength: 1 }),
  },
  { noNullPrototype: true }
);

/** a, then b derived from a, then c derived from b. */
const derivedTripleArb: fc.Arbitrary<[SemVer, SemVer, SemVer]> = fc
  .tuple(semverArb, perturbationsArb, perturbationsArb)
  .map(([a, p1, p2]) => {
    const b = perturbAll(a, p1);
    return [a, b, perturbAll(b, p2)];
  });

const tripleArb: fc.Arbitrary<[SemVer, SemVer, SemVer]> = fc.oneof(
  { weight: 5, arbitrary: derivedTripleArb },
  { weight: 3, arbitrary: fc.tuple(smallSemverArb, smallSemverArb, smallSemverArb) },
  { weight: 1, arbitrary: fc.tuple(semverArb, semverArb, semverArb) }
);

const pairArb: fc.Arbitrary<[SemVer, SemVer]> = tripleArb.map(([a, b]) => [a, b]);

/** A list of versions around one base, plus the same list shuffled. */
const versionListArb: fc.Arbitrary<{ list: SemVer[]; shuffled: SemVer[] }> = fc
  .oneof(
    fc
      .tuple(semverArb, fc.array(perturbationsArb, { maxLength: 12 }))
      .map(([base, pss]) => [base, ...pss.map((ps) => perturbAll(base, ps))]),
    fc.array(smallSemverArb, { maxLength: 12 })
  )
  .chain((list) =>
    fc
      .shuffledSubarray(list, { minLength: list.length, maxLength: list.length })
      .map((shuffled) => ({ list, shuffled }))
  );

function isUnitSign(r: number): boolean {
  return Object.is(r, -1) || Object.is(r, 0) || Object.is(r, 1);
}

function permutations<T>(items: readonly [T, T, T]): [T, T, T][] {
  const [a, b, c] = items;
  return [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ];
}

describe('Property 15: SemVer precedence is a total order that ignores build metadata', () => {
  it('returns only -1, 0, or 1, and is antisymmetric', () => {
    const seen = new Set<number>();
    fc.assert(
      fc.property(pairArb, ([a, b]) => {
        const ab = compareSemver(a, b);
        const ba = compareSemver(b, a);
        expect(isUnitSign(ab)).toBe(true);
        expect(isUnitSign(ba)).toBe(true);
        expect(ab + ba).toBe(0);
        seen.add(ab);
      }),
      { numRuns: NUM_RUNS }
    );
    expect([...seen].sort()).toEqual([-1, 0, 1]);
  });

  it('is reflexive', () => {
    fc.assert(
      fc.property(semverArb, (a) => {
        expect(compareSemver(a, a)).toBe(0);
        expect(compareSemver(a, clone(a))).toBe(0);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('is transitive over every ordering of related triples', () => {
    let strictChains = 0;
    let chainsWithTie = 0;
    fc.assert(
      fc.property(tripleArb, (triple) => {
        for (const [x, y, z] of permutations(triple)) {
          const xy = compareSemver(x, y);
          const yz = compareSemver(y, z);
          if (xy <= 0 && yz <= 0) {
            expect(compareSemver(x, z)).toBeLessThanOrEqual(0);
            if (xy < 0 && yz < 0) strictChains++;
            else chainsWithTie++;
          }
        }
      }),
      { numRuns: NUM_RUNS }
    );
    expect(strictChains).toBeGreaterThan(0);
    expect(chainsWithTie).toBeGreaterThan(0);
  });

  it('ignores build metadata', () => {
    fc.assert(
      fc.property(pairArb, buildArb, buildArb, ([a, b], buildA, buildB) => {
        const a2 = { ...clone(a), build: buildA };
        const b2 = { ...clone(b), build: buildB };
        expect(compareSemver(a2, b2)).toBe(compareSemver(a, b));
        expect(compareSemver(a, a2)).toBe(0);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('ranks a prerelease below the same major.minor.patch without one', () => {
    fc.assert(
      fc.property(
        semverArb,
        fc.array(identifierArb, { minLength: 1, maxLength: 4 }),
        buildArb,
        (version, prerelease, releaseBuild) => {
          const pre: SemVer = { ...clone(version), prerelease };
          const release: SemVer = { ...clone(version), prerelease: [], build: releaseBuild };
          expect(compareSemver(pre, release)).toBe(-1);
          expect(compareSemver(release, pre)).toBe(1);
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });

  it('sorts to the same precedence sequence regardless of input order', () => {
    fc.assert(
      fc.property(versionListArb, ({ list, shuffled }) => {
        const sorted = [...list].sort(compareSemver);
        const sortedShuffled = [...shuffled].sort(compareSemver);
        expect(sortedShuffled).toHaveLength(sorted.length);
        for (let i = 0; i < sorted.length; i++) {
          expect(compareSemver(sorted[i] as SemVer, sortedShuffled[i] as SemVer)).toBe(0);
          if (i > 0) {
            expect(compareSemver(sorted[i - 1] as SemVer, sorted[i] as SemVer)).toBeLessThanOrEqual(0);
          }
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });
});
