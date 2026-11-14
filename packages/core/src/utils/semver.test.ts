import { describe, it, expect } from 'vitest';
import { parseSemver, formatSemver, compareSemver, type SemVer } from './semver.js';

function parsed(input: string): SemVer {
  const version = parseSemver(input);
  if (version === null) throw new Error(`expected ${input} to parse`);
  return version;
}

describe('parseSemver', () => {
  it('parses major, minor, patch, prerelease, and build', () => {
    expect(parseSemver('1.2.3-alpha.1+build.5')).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ['alpha', 1],
      build: ['build', '5'],
    });
    expect(parseSemver('0.0.0')).toEqual({ major: 0, minor: 0, patch: 0, prerelease: [], build: [] });
  });

  it('keeps alphanumeric identifiers with leading digits as strings', () => {
    expect(parsed('1.0.0-0abc.01a').prerelease).toEqual(['0abc', '01a']);
  });

  it('allows leading zeros in build metadata', () => {
    expect(parsed('1.0.0+001').build).toEqual(['001']);
  });

  it.each(['v1.2.3', '1.2', '01.2.3', '1.2.3-01', ''])('rejects %j', (input) => {
    expect(parseSemver(input)).toBeNull();
  });

  it.each(['1.2.3.4', ' 1.2.3', '1.2.3 ', '1.2.3-', '1.2.3+', '1.2.3-a..b', '=1.2.3', '^1.2.3'])(
    'rejects %j',
    (input) => {
      expect(parseSemver(input)).toBeNull();
    }
  );

  it('rejects numeric parts above Number.MAX_SAFE_INTEGER', () => {
    const tooBig = '9007199254740992';
    expect(parseSemver(`${tooBig}.0.0`)).toBeNull();
    expect(parseSemver(`0.${tooBig}.0`)).toBeNull();
    expect(parseSemver(`0.0.${tooBig}`)).toBeNull();
    expect(parseSemver(`1.0.0-${tooBig}`)).toBeNull();
    expect(parsed(`${Number.MAX_SAFE_INTEGER}.0.0`).major).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('formatSemver', () => {
  it.each(['1.2.3', '1.0.0-alpha.1', '1.0.0+build.5', '1.0.0-rc.1+sha.abc', '0.0.0-0'])(
    'formats %s back to the same string',
    (input) => {
      expect(formatSemver(parsed(input))).toBe(input);
    }
  );
});

describe('compareSemver', () => {
  it('follows the semver.org precedence chain', () => {
    const chain = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
    ].map(parsed);
    for (let i = 0; i < chain.length; i++) {
      for (let j = 0; j < chain.length; j++) {
        const expected = i < j ? -1 : i > j ? 1 : 0;
        expect(compareSemver(chain[i]!, chain[j]!)).toBe(expected);
      }
    }
  });

  it('compares major, minor, and patch numerically', () => {
    expect(compareSemver(parsed('1.0.0'), parsed('2.0.0'))).toBe(-1);
    expect(compareSemver(parsed('2.1.0'), parsed('2.0.9'))).toBe(1);
    expect(compareSemver(parsed('2.1.10'), parsed('2.1.9'))).toBe(1);
  });

  it('ignores build metadata', () => {
    expect(compareSemver(parsed('1.0.0+a'), parsed('1.0.0+b'))).toBe(0);
    expect(compareSemver(parsed('1.0.0-rc.1+a'), parsed('1.0.0-rc.1'))).toBe(0);
  });
});
