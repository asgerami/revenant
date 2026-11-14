// Strict SemVer 2.0.0 parsing, printing, and precedence (https://semver.org).
// Dependency-free so packages/core does not need a semver library.

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: (string | number)[]; // numeric identifiers as numbers
  build: string[];
}

// Official regular expression from semver.org (numbered capture groups variant).
const SEMVER_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const NUMERIC_IDENTIFIER = /^(0|[1-9]\d*)$/;

function toSafeInteger(digits: string): number | null {
  const value = Number(digits);
  return Number.isSafeInteger(value) ? value : null;
}

/** Strict SemVer 2.0.0. Returns null for anything else, including a leading "v",
 *  leading zeros in numeric identifiers, or parts above Number.MAX_SAFE_INTEGER. */
export function parseSemver(input: string): SemVer | null {
  const match = SEMVER_REGEX.exec(input);
  if (match === null) return null;

  const [, majorStr, minorStr, patchStr, prereleaseStr, buildStr] = match;
  if (majorStr === undefined || minorStr === undefined || patchStr === undefined) return null;

  const major = toSafeInteger(majorStr);
  const minor = toSafeInteger(minorStr);
  const patch = toSafeInteger(patchStr);
  if (major === null || minor === null || patch === null) return null;

  const prerelease: (string | number)[] = [];
  if (prereleaseStr !== undefined) {
    for (const identifier of prereleaseStr.split('.')) {
      if (NUMERIC_IDENTIFIER.test(identifier)) {
        const value = toSafeInteger(identifier);
        if (value === null) return null;
        prerelease.push(value);
      } else {
        prerelease.push(identifier);
      }
    }
  }

  const build = buildStr !== undefined ? buildStr.split('.') : [];

  return { major, minor, patch, prerelease, build };
}

/** Inverse of parseSemver for every value parseSemver can return. */
export function formatSemver(version: SemVer): string {
  let result = `${version.major}.${version.minor}.${version.patch}`;
  if (version.prerelease.length > 0) result += `-${version.prerelease.join('.')}`;
  if (version.build.length > 0) result += `+${version.build.join('.')}`;
  return result;
}

function compareNumbers(a: number, b: number): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

// §11.4: numeric identifiers compare numerically, alphanumeric ones in ASCII order,
// and numeric identifiers always have lower precedence than alphanumeric ones.
function compareIdentifiers(a: string | number, b: string | number): -1 | 0 | 1 {
  const aNumeric = typeof a === 'number';
  const bNumeric = typeof b === 'number';
  if (aNumeric && bNumeric) return compareNumbers(a, b);
  if (aNumeric) return -1;
  if (bNumeric) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** SemVer 2.0.0 §11 precedence. Build metadata is ignored. Returns -1, 0, or 1. */
export function compareSemver(a: SemVer, b: SemVer): -1 | 0 | 1 {
  const core =
    compareNumbers(a.major, b.major) ||
    compareNumbers(a.minor, b.minor) ||
    compareNumbers(a.patch, b.patch);
  if (core !== 0) return core;

  // §11.3: a version without prerelease has higher precedence than one with.
  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const length = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < length; i++) {
    const result = compareIdentifiers(aPre[i] as string | number, bPre[i] as string | number);
    if (result !== 0) return result;
  }
  // §11.4.4: a larger set of prerelease fields has higher precedence when all preceding are equal.
  return compareNumbers(aPre.length, bPre.length);
}
