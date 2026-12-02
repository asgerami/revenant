import { describe, expect, it } from 'vitest';
import { classifyDependencySpec, resolvePublishedVersion } from './version-resolution.js';

describe('classifyDependencySpec', () => {
  it.each([
    'latest', 'next', 'npm:other@^1.0.0', 'git+https://x.test/a.git', 'github:user/repo', 'user/repo',
    'https://x.test/a.tgz', 'file:../a', 'link:../a', 'workspace:*', 'foo:bar', './local', '../up',
  ])('marks %s unsupported', (spec) => {
    expect(classifyDependencySpec(spec).kind).toBe('unsupported');
  });
  it.each(['^1.2.3', '~1.2', '*', '', 'x', '1.x', '>=1 <2', '1.0.0 - 2.0.0', '^1 || ^2', '1.0.0-beta.1'])(
    'accepts %j', (spec) => {
      expect(classifyDependencySpec(spec).kind).toBe('semver');
    });
  it('marks garbage invalid', () => {
    expect(classifyDependencySpec('>>1.0.0!!')).toEqual({ kind: 'invalid', code: 'invalid-version-range' });
  });
});

describe('resolvePublishedVersion', () => {
  const versions = ['2.0.0', '1.2.0', '1.0.0', '1.5.0-beta.1', '1.1.0', 'not-semver', 'v1.0.1', '3.0.0-rc.1'];
  const pick = (range: string) => resolvePublishedVersion(range, versions);
  it('chooses the lowest actual match, not minVersion', () => {
    expect(pick('^1.1.0')).toEqual({ status: 'resolved', version: '1.1.0' });
    expect(pick('~1.2.0')).toEqual({ status: 'resolved', version: '1.2.0' });
    expect(pick('^1.0.0 || ^2.0.0')).toEqual({ status: 'resolved', version: '1.0.0' });
    expect(pick('1.1.0 - 1.9.0')).toEqual({ status: 'resolved', version: '1.1.0' });
    expect(pick('*')).toEqual({ status: 'resolved', version: '1.0.0' });
    expect(pick('>=1.1.5')).toEqual({ status: 'resolved', version: '1.2.0' });
  });
  it('uses default prerelease semantics and skips invalid keys', () => {
    expect(pick('^1.3.0')).toMatchObject({ code: 'no-published-version-satisfies-range' });
    expect(pick('^3.0.0-rc.0')).toEqual({ status: 'resolved', version: '3.0.0-rc.1' });
    expect(pick('1.0.1')).toMatchObject({ code: 'no-published-version-satisfies-range' });
  });
  it('does not accept an exact unpublished version', () => {
    expect(pick('1.9.9')).toMatchObject({ code: 'no-published-version-satisfies-range' });
    expect(resolvePublishedVersion('^1.0.0', [])).toMatchObject({ code: 'no-published-version-satisfies-range' });
  });
  it('returns structured errors for bad specs', () => {
    expect(pick('latest')).toMatchObject({ code: 'unsupported-dependency-spec' });
    expect(pick('>>1!!')).toMatchObject({ code: 'invalid-version-range' });
  });
});
