// Feature: prescriber, Property 13: OSV fixed version matches a reference model
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { parseOSVVulnerabilities } from './parser.js';
import type { OSVVulnerability } from './fetcher.js';
import { compareSemver, parseSemver, type SemVer } from '../../utils/semver.js';
import {
  invalidSemverStringArb,
  renderSemver,
  semverArb,
  semverStringArb,
} from '../../utils/semver.arbitraries.js';

type Affected = NonNullable<OSVVulnerability['affected']>[number];
type Range = NonNullable<Affected['ranges']>[number];
type OSVEvent = Range['events'][number];

/**
 * Naive reference model, written from Requirements 8.2 to 8.5 rather than from the parser:
 * flatten every `fixed` value of the matching entries, then filter and sort with compareSemver.
 *
 * `lowest` is the full group of fixed values that share the minimum precedence. The spec says
 * "the lowest fixed event value" and does not pick between strings of equal precedence (for
 * example `1.2.3` and `1.2.3+build`), so the parser may return any member of that group.
 */
function reference(
  vuln: OSVVulnerability,
  packageName: string,
  resolvedVersion: string
): { hasFix: boolean; lowest: string[] } {
  const fixedValues = (vuln.affected ?? [])
    .filter((a) => a.package.ecosystem === 'npm' && a.package.name === packageName)
    .flatMap((a) => a.ranges ?? [])
    .filter((r) => r.type === 'SEMVER' || r.type === 'ECOSYSTEM')
    .flatMap((r) => r.events)
    .map((e) => e.fixed)
    .filter((f): f is string => typeof f === 'string');

  const hasFix = fixedValues.length > 0;
  const resolved = parseSemver(resolvedVersion);
  if (resolved === null) return { hasFix, lowest: [] };

  const above = fixedValues
    .map((raw) => ({ raw, parsed: parseSemver(raw) }))
    .filter((c): c is { raw: string; parsed: SemVer } => c.parsed !== null)
    .filter((c) => compareSemver(c.parsed, resolved) > 0)
    .sort((a, b) => compareSemver(a.parsed, b.parsed));

  const first = above[0];
  if (first === undefined) return { hasFix, lowest: [] };
  const lowest = above.filter((c) => compareSemver(c.parsed, first.parsed) === 0).map((c) => c.raw);
  return { hasFix, lowest };
}

const SUBJECTS = ['lodash', 'left-pad', '@scope/pkg'] as const;

/** Names that must not match the subject: siblings, case changes, padding, other subjects. */
function otherNamesFor(subject: string): string[] {
  return [
    `${subject}-es`,
    `${subject}.template`,
    subject.toUpperCase(),
    ` ${subject}`,
    ...SUBJECTS.filter((s) => s !== subject),
  ];
}

const ecosystemArb = fc.oneof(
  { weight: 4, arbitrary: fc.constant('npm') },
  { weight: 1, arbitrary: fc.constantFrom('NPM', 'npm ', 'RubyGems', 'PyPI', 'crates.io') }
);

const rangeTypeArb = fc.oneof(
  { weight: 2, arbitrary: fc.constant('SEMVER') },
  { weight: 2, arbitrary: fc.constant('ECOSYSTEM') },
  { weight: 1, arbitrary: fc.constantFrom('GIT', 'semver') }
);

/** Versions derived from the resolved base: equal, equal with build metadata, below, above. */
function relativeVersions(base: SemVer): string[] {
  const out = [
    renderSemver(base),
    renderSemver({ ...base, build: ['build', '1'] }),
    renderSemver({ ...base, patch: base.patch + 1, prerelease: [], build: [] }),
    renderSemver({ ...base, minor: base.minor + 1, patch: 0, prerelease: [], build: [] }),
    renderSemver({ ...base, major: base.major + 1, minor: 0, patch: 0, prerelease: [], build: [] }),
  ];
  if (base.prerelease.length > 0) {
    // Same core without prerelease orders above the base; a shorter prefix orders below it.
    out.push(renderSemver({ ...base, prerelease: [], build: [] }));
    out.push(renderSemver({ ...base, prerelease: [...base.prerelease, 'x'], build: [] }));
  } else {
    out.push(renderSemver({ ...base, prerelease: ['alpha'], build: [] }));
    out.push(renderSemver({ ...base, prerelease: [0], build: [] }));
  }
  if (base.patch > 0) out.push(renderSemver({ ...base, patch: base.patch - 1, build: [] }));
  if (base.major > 0) out.push(renderSemver({ ...base, major: base.major - 1, build: [] }));
  return out;
}

function fixedValueArb(base: SemVer): fc.Arbitrary<string> {
  return fc.oneof(
    { weight: 5, arbitrary: fc.constantFrom(...relativeVersions(base)) },
    { weight: 2, arbitrary: semverStringArb },
    { weight: 1, arbitrary: invalidSemverStringArb },
    { weight: 1, arbitrary: fc.constantFrom('', '*', 'latest', '1.2', 'a1b2c3d4e5f6', '0') }
  );
}

function eventArb(base: SemVer): fc.Arbitrary<OSVEvent> {
  return fc.oneof(
    { weight: 3, arbitrary: fixedValueArb(base).map((fixed) => ({ fixed })) },
    { weight: 1, arbitrary: fc.constantFrom('0', '1.0.0').map((introduced) => ({ introduced })) },
    {
      weight: 1,
      arbitrary: fc
        .tuple(fc.constant('0'), fixedValueArb(base))
        .map(([introduced, fixed]) => ({ introduced, fixed })),
    }
  );
}

function rangeArb(base: SemVer): fc.Arbitrary<Range> {
  return fc.record(
    { type: rangeTypeArb, events: fc.array(eventArb(base), { maxLength: 4 }) },
    { noNullPrototype: true }
  );
}

function affectedArb(base: SemVer, subject: string): fc.Arbitrary<Affected> {
  const nameArb = fc.oneof(
    { weight: 3, arbitrary: fc.constant(subject) },
    { weight: 2, arbitrary: fc.constantFrom(...otherNamesFor(subject)) }
  );
  return fc.record(
    {
      package: fc.record({ name: nameArb, ecosystem: ecosystemArb }, { noNullPrototype: true }),
      ranges: fc.array(rangeArb(base), { maxLength: 3 }),
    },
    { noNullPrototype: true, requiredKeys: ['package'] }
  );
}

const idArb = fc.stringMatching(/^(GHSA|CVE|OSV)-[a-z0-9-]{1,12}$/);

function vulnArb(base: SemVer, subject: string): fc.Arbitrary<OSVVulnerability> {
  return fc.record(
    { id: idArb, affected: fc.array(affectedArb(base, subject), { maxLength: 4 }) },
    { noNullPrototype: true, requiredKeys: ['id'] }
  );
}

const scenarioArb = fc
  .tuple(semverArb, fc.constantFrom(...SUBJECTS))
  .chain(([base, subject]) =>
    fc.record({
      subject: fc.constant(subject),
      resolvedVersion: fc.oneof(
        { weight: 6, arbitrary: fc.constant(renderSemver(base)) },
        { weight: 1, arbitrary: fc.constant(`v${renderSemver(base)}`) },
        { weight: 1, arbitrary: invalidSemverStringArb },
        { weight: 1, arbitrary: fc.constantFrom('', 'latest', '1.2') }
      ),
      vulns: fc.array(vulnArb(base, subject), { maxLength: 6 }),
    })
  );

describe('Property 13: OSV fixed version matches a reference model', () => {
  /**
   * **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**
   */
  it('hasFix and fixedVersion match the naive reference for every record', () => {
    let records = 0;
    let withFixedVersion = 0;
    let hasFixWithoutVersion = 0;

    fc.assert(
      fc.property(scenarioArb, ({ subject, resolvedVersion, vulns }) => {
        const result = parseOSVVulnerabilities(vulns, subject, resolvedVersion);

        // IDs and order are preserved, one output per input record.
        expect(result.vulns.map((v) => v.id)).toEqual(vulns.map((v) => v.id));

        vulns.forEach((vuln, i) => {
          const actual = result.vulns[i]!;
          const expected = reference(vuln, subject, resolvedVersion);
          records++;

          // Requirement 8.5
          expect(actual.hasFix).toBe(expected.hasFix);

          // Requirements 8.2, 8.3, 8.4
          if (expected.lowest.length === 0) {
            expect(actual.fixedVersion).toBeNull();
          } else {
            expect(actual.fixedVersion).not.toBeNull();
            expect(expected.lowest).toContain(actual.fixedVersion);
          }

          // Requirement 8.6
          if (actual.fixedVersion !== null) {
            expect(actual.hasFix).toBe(true);
            withFixedVersion++;
          } else if (actual.hasFix) {
            hasFixWithoutVersion++;
          }
        });
      }),
      { numRuns: 300 }
    );

    // The generator must exercise both the "fix above resolved" and "fix but none above" paths.
    expect(records).toBeGreaterThan(300);
    expect(withFixedVersion).toBeGreaterThan(50);
    expect(hasFixWithoutVersion).toBeGreaterThan(20);
  });
});
