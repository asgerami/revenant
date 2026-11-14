// Feature: prescriber, Property 12: Upgrade prescription
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import type { PackageSignals } from '../types.js';
import { compareSemver, parseSemver, type SemVer } from '../utils/semver.js';
import {
  fixedVulnArb,
  makeSubjectArb,
  parseableFixedVersionArb,
  subjectArb,
  type Subject,
} from './arbitraries.js';
import { planPrescriptions } from './plan.js';

type Vuln = PackageSignals['vulns'][number];

const NUM_RUNS = 300;

/** A vulnerability with `hasFix: true` and a `fixedVersion` that `parseSemver` accepts. */
const parseableFixedVulnArb: fc.Arbitrary<Vuln> = fc
  .tuple(fixedVulnArb, parseableFixedVersionArb)
  .map(([v, fixedVersion]) => ({ ...v, fixedVersion }));

/**
 * DYING subjects with 1..3 extra parseable fixed vulnerabilities inserted at random
 * positions. Adding a fixed vulnerability keeps both DYING causes (an unfixed
 * vulnerability, or vulnerabilities with a stale commit) true, so the state stays DYING;
 * the test re-checks the state with `classify` anyway.
 */
const dyingWithFixArb: fc.Arbitrary<Subject> = fc
  .tuple(
    makeSubjectArb({ states: ['DYING'] }),
    fc.array(fc.tuple(parseableFixedVulnArb, fc.nat()), { minLength: 1, maxLength: 3 })
  )
  .map(([subject, inserts]) => {
    let vulns = subject.signals.vulns;
    for (const [vuln, position] of inserts) {
      const at = position % (vulns.length + 1);
      vulns = [...vulns.slice(0, at), vuln, ...vulns.slice(at)];
    }
    return { ...subject, signals: { ...subject.signals, vulns } };
  });

/**
 * Biased toward the upgrade path: DYING with a parseable fix (2/5), plain DYING (1/5,
 * often without any parseable fix), and any state (2/5, so DEAD, ZOMBIE, ALIVE, and
 * DORMANT subjects with parseable fixed versions are also exercised).
 */
const upgradeSubjectArb: fc.Arbitrary<Subject> = fc.oneof(
  { weight: 2, arbitrary: dyingWithFixArb },
  { weight: 1, arbitrary: makeSubjectArb({ states: ['DYING'] }) },
  { weight: 2, arbitrary: subjectArb }
);

interface ReferenceUpgrade {
  max: SemVer;
  candidates: string[];
  fixes: string[];
  unfixed: string[];
}

/** Naive reference for Requirement 10 over the vulnerabilities alone (state checked separately). */
function referenceUpgrade(vulns: readonly Vuln[]): ReferenceUpgrade | null {
  const parsed = vulns
    .filter((v) => v.fixedVersion !== null && parseSemver(v.fixedVersion) !== null)
    .map((v) => {
      const raw = v.fixedVersion as string;
      return { id: v.id, raw, version: parseSemver(raw) as SemVer };
    });
  if (parsed.length === 0) return null;
  const sorted = [...parsed].sort((a, b) => compareSemver(b.version, a.version));
  return {
    max: sorted[0]!.version,
    candidates: parsed.map((p) => p.raw),
    fixes: parsed.map((p) => p.id),
    unfixed: vulns
      .filter((v) => v.fixedVersion === null || parseSemver(v.fixedVersion) === null)
      .map((v) => v.id),
  };
}

describe('Property 12: Upgrade prescription', () => {
  /**
   * **Validates: Requirements 10.1, 10.2, 10.3, 10.4**
   *
   * The plan has an upgrade exactly when the state is DYING and some fixedVersion
   * parses. Its toVersion is one of the parseable fixed versions and is the highest by
   * SemVer precedence; fixes lists the IDs with a parseable fixedVersion and unfixed
   * lists the rest, each in signal order. DEAD, ZOMBIE, ALIVE, and DORMANT get none.
   */
  it('plans an upgrade to the highest parseable fixed version for DYING packages only', () => {
    let total = 0;
    let upgrades = 0;
    let withUnfixed = 0;
    let nonDyingWithParseable = 0;

    fc.assert(
      fc.property(upgradeSubjectArb, ({ signals, now, index }) => {
        total += 1;
        const plan = planPrescriptions(signals, now, index);
        expect(plan.state).toBe(classify(signals, now).state);

        const reference = referenceUpgrade(signals.vulns);
        if (plan.state !== 'DYING') {
          if (reference !== null) nonDyingWithParseable += 1;
          expect(plan.upgrade).toBeNull();
          return;
        }
        if (reference === null) {
          expect(plan.upgrade).toBeNull();
          return;
        }

        upgrades += 1;
        if (reference.unfixed.length > 0) withUnfixed += 1;
        const upgrade = plan.upgrade;
        expect(upgrade).not.toBeNull();
        if (upgrade === null) return;

        expect(upgrade.kind).toBe('upgrade');
        expect(upgrade.source).toBe('osv');
        expect(reference.candidates).toContain(upgrade.toVersion);
        const target = parseSemver(upgrade.toVersion);
        expect(target).not.toBeNull();
        if (target === null) return;
        expect(compareSemver(target, reference.max)).toBe(0);
        for (const raw of reference.candidates) {
          expect(compareSemver(target, parseSemver(raw) as SemVer)).toBeGreaterThanOrEqual(0);
        }
        expect(upgrade.fixes).toEqual(reference.fixes);
        expect(upgrade.unfixed).toEqual(reference.unfixed);
      }),
      { numRuns: NUM_RUNS }
    );

    // The upgrade path, with and without unfixed entries, and the non-DYING
    // "parseable fix but no upgrade" path are all exercised.
    expect(upgrades / total).toBeGreaterThanOrEqual(0.3);
    expect(withUnfixed).toBeGreaterThan(0);
    expect(nonDyingWithParseable).toBeGreaterThan(0);
  });
});
