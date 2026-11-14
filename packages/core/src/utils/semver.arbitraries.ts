/**
 * Shared fast-check generators for SemVer property tests.
 *
 * Test-only module: import it from `*.pbt.test.ts` files, never from runtime code.
 *
 * Stable exports (other property tests depend on these names and shapes):
 * - `numericPartArb`        a safe non-negative integer for MAJOR, MINOR, PATCH, or a numeric
 *                           prerelease identifier; biased toward 0, small values, and
 *                           `Number.MAX_SAFE_INTEGER`.
 * - `alphanumericIdentifierArb` a prerelease identifier with at least one `[a-zA-Z-]`,
 *                           possibly starting with digits (`1a`, `01-x`, `-`, `alpha`).
 * - `prereleaseIdentifierArb` either a numeric (`number`) or alphanumeric (`string`) identifier.
 * - `prereleaseArb`         0..4 prerelease identifiers (empty means "no prerelease").
 * - `buildIdentifierArb`    one build identifier `[0-9a-zA-Z-]+`; leading zeros and digit
 *                           strings above MAX_SAFE_INTEGER are legal here and are included.
 * - `buildArb`              0..3 build identifiers (empty means "no build metadata").
 * - `semverArb`             a `SemVer` value that `parseSemver` can return.
 * - `semverStringArb`       a canonical SemVer 2.0.0 string (the text form of `semverArb`).
 * - `semverWithStringArb`   `{ version, text }` where `text` is the canonical form of `version`.
 * - `invalidSemverStringArb` strings that look close to SemVer but must parse to null:
 *                           leading `v`, leading zeros in core or numeric prerelease parts,
 *                           or numeric parts above MAX_SAFE_INTEGER.
 *
 * Text forms are rendered by `renderSemver` in this module, independently of the
 * `formatSemver` under test.
 */
import fc from 'fast-check';
import type { SemVer } from './semver.js';

const DIGITS = '0123456789'.split('');
const NON_DIGITS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-'.split('');
const ALPHANUMERICS = [...DIGITS, ...NON_DIGITS];

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/** Safe non-negative integer, biased toward 0, small values, and the MAX_SAFE_INTEGER edge. */
export const numericPartArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 20 }) },
  { weight: 2, arbitrary: fc.constantFrom(MAX_SAFE, MAX_SAFE - 1) },
  { weight: 2, arbitrary: fc.maxSafeNat() }
);

/** Matches `\d*[a-zA-Z-][0-9a-zA-Z-]*`: optional digits (leading zeros allowed), one non-digit, tail. */
export const alphanumericIdentifierArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.string({ unit: fc.constantFrom(...DIGITS), maxLength: 3 }),
    fc.constantFrom(...NON_DIGITS),
    fc.string({ unit: fc.constantFrom(...ALPHANUMERICS), maxLength: 6 })
  )
  .map(([digits, nonDigit, tail]) => `${digits}${nonDigit}${tail}`);

/** A numeric identifier (as a number) or an alphanumeric identifier (as a string). */
export const prereleaseIdentifierArb: fc.Arbitrary<string | number> = fc.oneof(
  numericPartArb,
  alphanumericIdentifierArb
);

/** 0..4 prerelease identifiers. */
export const prereleaseArb: fc.Arbitrary<(string | number)[]> = fc.array(prereleaseIdentifierArb, {
  maxLength: 4,
});

/** One build identifier: any non-empty `[0-9a-zA-Z-]+`, with extra weight on digit-only forms. */
export const buildIdentifierArb: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: fc.constantFrom(...ALPHANUMERICS), minLength: 1, maxLength: 8 }),
  fc.string({ unit: fc.constantFrom(...DIGITS), minLength: 1, maxLength: 4 }),
  fc.constantFrom('0', '00', '007', '99999999999999999999', 'exp-sha')
);

/** 0..3 build identifiers. */
export const buildArb: fc.Arbitrary<string[]> = fc.array(buildIdentifierArb, { maxLength: 3 });

/**
 * A `SemVer` value in the exact shape `parseSemver` returns: a plain object
 * (fast-check 4 `fc.record` may otherwise emit null-prototype objects, which
 * `toStrictEqual` treats as different from `parseSemver` output).
 */
export const semverArb: fc.Arbitrary<SemVer> = fc.record(
  {
    major: numericPartArb,
    minor: numericPartArb,
    patch: numericPartArb,
    prerelease: prereleaseArb,
    build: buildArb,
  },
  { noNullPrototype: true }
);

interface SemVerParts {
  major: string;
  minor: string;
  patch: string;
  prerelease: string[];
  build: string[];
}

function toParts(version: SemVer): SemVerParts {
  return {
    major: String(version.major),
    minor: String(version.minor),
    patch: String(version.patch),
    prerelease: version.prerelease.map(String),
    build: [...version.build],
  };
}

function renderParts(parts: SemVerParts): string {
  const core = [parts.major, parts.minor, parts.patch].join('.');
  const pre = parts.prerelease.length > 0 ? '-' + parts.prerelease.join('.') : '';
  const build = parts.build.length > 0 ? '+' + parts.build.join('.') : '';
  return core + pre + build;
}

/** Canonical SemVer 2.0.0 text for a version, written independently of `formatSemver`. */
export function renderSemver(version: SemVer): string {
  return renderParts(toParts(version));
}

/** `{ version, text }` with `text` the canonical rendering of `version`. */
export const semverWithStringArb: fc.Arbitrary<{ version: SemVer; text: string }> = semverArb.map(
  (version) => ({ version, text: renderSemver(version) })
);

/** A canonical SemVer 2.0.0 string. */
export const semverStringArb: fc.Arbitrary<string> = semverArb.map(renderSemver);

/** A numeric part with at least one leading zero: "00", "01", "0123", ... */
const leadingZeroArb: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 1, max: 3 }), fc.oneof(fc.integer({ min: 0, max: 999 }), fc.maxSafeNat()))
  .map(([zeros, n]) => '0'.repeat(zeros) + String(n));

/** Decimal digits of an integer strictly above MAX_SAFE_INTEGER. */
const unsafeIntegerArb: fc.Arbitrary<string> = fc
  .oneof(
    fc.bigInt({ min: BigInt(MAX_SAFE) + 1n, max: BigInt(MAX_SAFE) + 1000n }),
    fc.bigInt({ min: BigInt(MAX_SAFE) + 1n, max: 10n ** 40n })
  )
  .map((n) => n.toString());

const coreKeyArb = fc.constantFrom<'major' | 'minor' | 'patch'>('major', 'minor', 'patch');

/** Replace one core part with `badPart`. */
function badCore(badPart: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return fc.tuple(semverArb, coreKeyArb, badPart).map(([version, key, bad]) => {
    const parts = toParts(version);
    parts[key] = bad;
    return renderParts(parts);
  });
}

/** Insert `badIdentifier` into the prerelease list at any position. */
function badPrerelease(badIdentifier: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return fc
    .tuple(semverArb, badIdentifier, fc.nat())
    .map(([version, bad, position]) => {
      const parts = toParts(version);
      const at = position % (parts.prerelease.length + 1);
      parts.prerelease.splice(at, 0, bad);
      return renderParts(parts);
    });
}

/** Strings one defect away from valid SemVer; every one must parse to null. */
export const invalidSemverStringArb: fc.Arbitrary<string> = fc.oneof(
  semverStringArb.map((text) => `v${text}`),
  badCore(leadingZeroArb),
  badPrerelease(leadingZeroArb),
  badCore(unsafeIntegerArb),
  badPrerelease(unsafeIntegerArb)
);
