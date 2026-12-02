import { describe, expect, it } from 'vitest';
import { ScanInputError } from './errors.js';
import { normalizeScanInput } from './input.js';

const gh = (repo: string) => normalizeScanInput({ type: 'github', repo });

describe('normalizeScanInput', () => {
  it('normalizes shorthand and URL forms to the same identity', () => {
    const expected = { type: 'github', owner: 'Octo-Cat', repo: 'Hello.World_x' };
    for (const form of [
      'Octo-Cat/Hello.World_x',
      'https://github.com/Octo-Cat/Hello.World_x',
      'https://github.com/Octo-Cat/Hello.World_x/',
      'https://github.com/Octo-Cat/Hello.World_x.git',
      'https://GITHUB.com/Octo-Cat/Hello.World_x.git/',
      '  Octo-Cat/Hello.World_x  ',
    ]) {
      expect(gh(form)).toEqual(expected);
    }
  });

  it('passes the local path through', () => {
    expect(normalizeScanInput({ type: 'local', path: './proj' })).toEqual({ type: 'local', path: './proj' });
    expect(() => normalizeScanInput({ type: 'local', path: ' ' })).toThrow(ScanInputError);
  });

  it.each([
    '',
    'octo',
    'octo/',
    '/repo',
    'a/b/c',
    'octo/..',
    'octo/.',
    '-octo/repo',
    'octo_x/repo',
    `${'a'.repeat(40)}/repo`,
    `octo/${'r'.repeat(101)}`,
    'octo/re po',
    'octo/re%2Fpo',
    'http://github.com/octo/repo',
    'ssh://github.com/octo/repo',
    'git@github.com:octo/repo.git',
    'https://gitlab.com/octo/repo',
    'https://www.github.com/octo/repo',
    'https://user@github.com/octo/repo',
    'https://user:pw@github.com/octo/repo',
    'https://github.com/octo/repo?x=1',
    'https://github.com/octo/repo#readme',
    'https://github.com/octo/repo/tree/main',
    'https://github.com/octo',
    'https://github.com/octo/..',
    'https://github.com/octo/.git',
    'https://github.com:8443/octo/repo',
  ])('rejects %j', (repo) => {
    expect(() => gh(repo)).toThrow(ScanInputError);
    try {
      gh(repo);
    } catch (e) {
      expect((e as ScanInputError).code).toBe('invalid-github-repository');
    }
  });
});
