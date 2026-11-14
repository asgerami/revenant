// Feature: prescriber, Property 14: SemVer round trip
//
// For any generated SemVer value (numeric parts up to Number.MAX_SAFE_INTEGER, prerelease
// identifiers mixing numbers and alphanumerics, optional build identifiers),
// parseSemver(formatSemver(v)) deeply equals v.
//
// **Validates: Requirements 12.1, 12.3, 12.4**
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatSemver, parseSemver } from './semver.js';
import {
  invalidSemverStringArb,
  semverArb,
  semverWithStringArb,
} from './semver.arbitraries.js';

const NUM_RUNS = 200;

describe('Property 14: SemVer round trip', () => {
  it('parseSemver(formatSemver(v)) deeply equals v', () => {
    fc.assert(
      fc.property(semverArb, (version) => {
        expect(parseSemver(formatSemver(version))).toStrictEqual(version);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('parses canonical text into its parts and formats it back unchanged', () => {
    fc.assert(
      fc.property(semverWithStringArb, ({ version, text }) => {
        const parsed = parseSemver(text);
        expect(parsed).toStrictEqual(version);
        expect(formatSemver(parsed as NonNullable<typeof parsed>)).toBe(text);
      }),
      { numRuns: NUM_RUNS }
    );
  });

  it('rejects a leading "v", leading zeros in numeric parts, and parts above MAX_SAFE_INTEGER', () => {
    fc.assert(
      fc.property(invalidSemverStringArb, (text) => {
        expect(parseSemver(text)).toBeNull();
      }),
      { numRuns: NUM_RUNS }
    );
  });
});
