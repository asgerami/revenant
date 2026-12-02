import { describe, expect, it } from 'vitest';
import { ScanManifestError } from './errors.js';
import { isScannableNpmName, parsePackageManifest } from './manifest.js';

const parse = (v: unknown) => parsePackageManifest(JSON.stringify(v));

describe('isScannableNpmName', () => {
  it.each(['a', 'lodash', '@types/node', 'Legacy_Pkg', 'a.b~c-d', '@a/b'])('accepts %s', (n) => {
    expect(isScannableNpmName(n)).toBe(true);
  });
  it.each(['', '.', '..', '@a', '@a/b/c', 'a/b', '@/b', '@a/', '-a', '_a', 'a%20b', 'a\\b', 'a b', '@a/..', 'a\n', 'a'.repeat(215), '.hidden'])(
    'rejects %j',
    (n) => {
      expect(isScannableNpmName(n)).toBe(false);
    }
  );
  it('rejects non-strings and accepts 214 chars', () => {
    expect(isScannableNpmName(5)).toBe(false);
    expect(isScannableNpmName('a'.repeat(214))).toBe(true);
  });
});

describe('parsePackageManifest', () => {
  it('throws for missing, malformed, non-object and bad sections', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        expect(e).toBeInstanceOf(ScanManifestError);
        return (e as ScanManifestError).code;
      }
      return 'none';
    };
    expect(code(() => parsePackageManifest(''))).toBe('manifest-missing');
    expect(code(() => parsePackageManifest('{'))).toBe('manifest-invalid-json');
    for (const v of ['[]', 'null', '"x"', '3']) expect(code(() => parsePackageManifest(v))).toBe('manifest-not-object');
    expect(code(() => parse({ dependencies: [] }))).toBe('manifest-invalid-section');
    expect(code(() => parse({ devDependencies: 'x' }))).toBe('manifest-invalid-section');
    expect(code(() => parse({ dependencies: null }))).toBe('manifest-invalid-section');
  });

  it('collects prod and dev sorted by code unit', () => {
    const r = parse({ dependencies: { b: '1', Z: '2' }, devDependencies: { a: '3', '@x/y': '4' } });
    expect(r.dependencies.map((d) => [d.name, d.kind, d.range])).toEqual([
      ['@x/y', 'dev', '4'],
      ['Z', 'prod', '2'],
      ['a', 'dev', '3'],
      ['b', 'prod', '1'],
    ]);
    expect(r.issues).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('empty manifest is valid', () => {
    expect(parse({})).toMatchObject({ dependencies: [], hasWorkspaces: false });
  });

  it('production wins duplicates with one warning naming both', () => {
    const r = parse({ dependencies: { x: '^1' }, devDependencies: { x: '^2' } });
    expect(r.dependencies).toHaveLength(1);
    expect(r.dependencies[0]).toMatchObject({ name: 'x', range: '^1', kind: 'prod' });
    expect(r.dependencies[0]?.warnings).toHaveLength(1);
    const w = r.dependencies[0]?.warnings[0];
    expect(w?.code).toBe('duplicate-dependency');
    expect(w?.message).toContain('^1');
    expect(w?.message).toContain('^2');
  });

  it('turns invalid names and values into issues without dropping siblings', () => {
    const r = parse({ dependencies: { 'bad name': '1', ok: '1', num: 5, nul: null }, devDependencies: { '..': '1' } });
    expect(r.dependencies.map((d) => d.name)).toEqual(['ok']);
    expect(r.issues.map((i) => [i.dependency.name, i.code])).toEqual([
      ['..', 'invalid-package-name'],
      ['bad name', 'invalid-package-name'],
      ['nul', 'invalid-dependency-value'],
      ['num', 'invalid-dependency-value'],
    ]);
    expect(r.issues[0]?.dependency.kind).toBe('dev');
    expect(r.issues[0]?.dependency.range).toBe('1');
    expect(r.issues[3]?.dependency.range).toBeUndefined();
  });

  it('counts ignored optional/peer entries', () => {
    const r = parse({ optionalDependencies: { a: '1', b: '1' }, peerDependencies: { c: '1' } });
    expect(r.ignoredOptionalCount).toBe(2);
    expect(r.ignoredPeerCount).toBe(1);
    expect(r.warnings.map((w) => w.code)).toEqual(['optional-dependencies-ignored', 'peer-dependencies-ignored']);
    expect(parse({ optionalDependencies: {}, peerDependencies: [] }).warnings).toEqual([]);
  });

  it('detects workspaces', () => {
    expect(parse({ workspaces: ['a'] }).hasWorkspaces).toBe(true);
    expect(parse({ workspaces: { packages: ['a'] } }).hasWorkspaces).toBe(true);
    expect(parse({ workspaces: 'a' }).hasWorkspaces).toBe(false);
  });

  it('does not mutate its input string and is repeatable', () => {
    const text = JSON.stringify({ dependencies: { a: '1' } });
    const copy = String(text);
    expect(parsePackageManifest(text)).toEqual(parsePackageManifest(text));
    expect(text).toBe(copy);
  });
});
