import { describe, expect, it } from 'vitest';
import { createLockfileResolver } from './index.js';

const dep = (name: string, range: string, kind: 'prod' | 'dev' = 'prod') => ({ name, range, kind });

describe('pnpm resolver', () => {
  const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      react-dom:
        specifier: ^18.2.0
        version: 18.2.0(react@18.2.0)
      '@scope/pkg':
        specifier: ~1.0.0
        version: 1.0.3
    devDependencies:
      lodash:
        specifier: ^4.17.0
        version: 4.17.21
  packages/other:
    dependencies:
      lodash:
        specifier: ^3.0.0
        version: 3.10.1
snapshots:
  lodash@3.10.1: {}
  lodash@4.17.21: {}
`;
  const r = createLockfileResolver({ type: 'pnpm', name: 'pnpm-lock.yaml', content: lock });
  it('strips peer suffix, handles scoped and dev entries', () => {
    expect(r.resolve(dep('react-dom', '^18.2.0'))).toEqual({ status: 'resolved', version: '18.2.0' });
    expect(r.resolve(dep('@scope/pkg', '~1.0.0'))).toEqual({ status: 'resolved', version: '1.0.3' });
    expect(r.resolve(dep('lodash', '^4.17.0', 'dev'))).toEqual({ status: 'resolved', version: '4.17.21' });
  });
  it('reports mismatch for range, kind, and absence', () => {
    expect(r.resolve(dep('lodash', '^3.0.0', 'dev'))).toMatchObject({ code: 'lockfile-range-mismatch' });
    expect(r.resolve(dep('lodash', '^4.17.0', 'prod'))).toMatchObject({ code: 'lockfile-range-mismatch' });
    expect(r.resolve(dep('missing', '^1.0.0'))).toEqual({ status: 'absent' });
  });
  it('flags malformed input', () => {
    const bad = createLockfileResolver({ type: 'pnpm', name: 'pnpm-lock.yaml', content: 'importers: 3' });
    expect(bad.resolve(dep('a', '1.0.0'))).toMatchObject({ code: 'malformed-lockfile' });
  });
  it('supports legacy v5 direct maps with specifiers', () => {
    const legacy = `lockfileVersion: 5.4
specifiers:
  lodash: ^4.0.0
dependencies:
  lodash: 4.17.21
packages:
  /lodash/3.0.0: {}
`;
    const lr = createLockfileResolver({ type: 'pnpm', name: 'pnpm-lock.yaml', content: legacy });
    expect(lr.resolve(dep('lodash', '^4.0.0'))).toEqual({ status: 'resolved', version: '4.17.21' });
  });
});

describe('npm resolver', () => {
  const lock = (over: object = {}) =>
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/foo/node_modules/ms': { version: '1.0.0' },
        'node_modules/ms': { version: '2.1.3' },
        'node_modules/@scope/pkg': { version: '1.2.3' },
        '': { dependencies: { ms: '^2.0.0', '@scope/pkg': '^1.0.0', gone: '^1.0.0' }, devDependencies: { foo: '^1' } },
        ...over,
      },
    });
  const r = createLockfileResolver({ type: 'npm', name: 'package-lock.json', content: lock() });
  it('uses only the direct entry', () => {
    expect(r.resolve(dep('ms', '^2.0.0'))).toEqual({ status: 'resolved', version: '2.1.3' });
    expect(r.resolve(dep('@scope/pkg', '^1.0.0'))).toEqual({ status: 'resolved', version: '1.2.3' });
  });
  it('never uses nested entries and reports absent', () => {
    expect(r.resolve(dep('gone', '^1.0.0'))).toEqual({ status: 'absent' });
  });
  it('detects mismatch and wrong kind', () => {
    expect(r.resolve(dep('ms', '^1.0.0'))).toMatchObject({ code: 'lockfile-range-mismatch' });
    expect(r.resolve(dep('ms', '^2.0.0', 'dev'))).toMatchObject({ code: 'lockfile-range-mismatch' });
  });
  it('rejects unsupported and malformed lockfiles', () => {
    const v1 = createLockfileResolver({ type: 'npm', name: 'package-lock.json', content: '{"lockfileVersion":1}' });
    expect(v1.resolve(dep('ms', '1.0.0'))).toMatchObject({ code: 'unsupported-lockfile' });
    const noRoot = createLockfileResolver({
      type: 'npm',
      name: 'package-lock.json',
      content: '{"lockfileVersion":3,"packages":{}}',
    });
    expect(noRoot.resolve(dep('ms', '1.0.0'))).toMatchObject({ code: 'malformed-lockfile' });
    const junk = createLockfileResolver({ type: 'npm', name: 'package-lock.json', content: '{' });
    expect(junk.resolve(dep('ms', '1.0.0'))).toMatchObject({ code: 'malformed-lockfile' });
  });
});

describe('yarn resolvers', () => {
  const classic = `# yarn lockfile v1

"@scope/pkg@^1.0.0", "@scope/pkg@^1.1.0":
  version "1.1.5"
  resolved "https://example.test/x"

ms@^1.0.0:
  version "1.0.0"

ms@^2.0.0, ms@~2.1.0:
  version "2.1.3"
`;
  const r = createLockfileResolver({ type: 'yarn-classic', name: 'yarn.lock', content: classic });
  it('matches exact selectors among grouped entries', () => {
    expect(r.resolve(dep('ms', '^2.0.0'))).toEqual({ status: 'resolved', version: '2.1.3' });
    expect(r.resolve(dep('ms', '~2.1.0'))).toEqual({ status: 'resolved', version: '2.1.3' });
    expect(r.resolve(dep('ms', '^1.0.0'))).toEqual({ status: 'resolved', version: '1.0.0' });
    expect(r.resolve(dep('@scope/pkg', '^1.1.0'))).toEqual({ status: 'resolved', version: '1.1.5' });
  });
  it('is absent for an unlisted selector', () => {
    expect(r.resolve(dep('ms', '^3.0.0'))).toEqual({ status: 'absent' });
  });
  it('reports malformed Classic and mismatching locks', () => {
    const bad = createLockfileResolver({ type: 'yarn-classic', name: 'yarn.lock', content: 'ms@^1.0.0:\n  resolved "x"\n' });
    expect(bad.resolve(dep('ms', '^1.0.0'))).toMatchObject({ code: 'malformed-lockfile' });
    const off = createLockfileResolver({ type: 'yarn-classic', name: 'yarn.lock', content: 'ms@^1.0.0:\n  version "2.0.0"\n' });
    expect(off.resolve(dep('ms', '^1.0.0'))).toMatchObject({ code: 'lockfile-range-mismatch' });
  });
  it('rejects Berry', () => {
    const berry = createLockfileResolver({ type: 'yarn-berry', name: 'yarn.lock', content: '__metadata:\n  version: 8\n' });
    expect(berry.resolve(dep('ms', '^1.0.0'))).toMatchObject({ code: 'unsupported-yarn-berry' });
    const sneaky = createLockfileResolver({ type: 'yarn-classic', name: 'yarn.lock', content: '__metadata:\n  version: 8\n' });
    expect(sneaky.resolve(dep('ms', '^1.0.0'))).toMatchObject({ code: 'unsupported-yarn-berry' });
  });
  it('none is absent', () => {
    expect(createLockfileResolver({ type: 'none' }).resolve(dep('ms', '1.0.0'))).toEqual({ status: 'absent' });
  });
});
