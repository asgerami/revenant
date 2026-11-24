import { describe, expect, it } from 'vitest';
import type { DirectLockfileResolver, LockResolution } from './index.js';
import { detectLockfileType, selectLockfile } from './index.js';

const LOCKFILES = [
  { name: 'pnpm-lock.yaml', content: 'lockfileVersion: 9' },
  { name: 'package-lock.json', content: '{"lockfileVersion":3}' },
  { name: 'yarn.lock', content: '# yarn lockfile v1' },
] as const;

function permutations<T>(values: readonly T[]): T[][] {
  if (values.length === 0) return [[]];

  return values.flatMap((value, index) =>
    permutations([...values.slice(0, index), ...values.slice(index + 1)]).map((rest) => [
      value,
      ...rest,
    ])
  );
}

const subsetPermutations = Array.from({ length: 1 << LOCKFILES.length }, (_, mask) =>
  LOCKFILES.filter((_, index) => (mask & (1 << index)) !== 0)
).flatMap((subset) => permutations(subset));

describe('selectLockfile', () => {
  it.each(subsetPermutations)(
    'uses fixed precedence for recognized subset/permutation %#',
    (...files) => {
      const result = selectLockfile(files);
      const expected = LOCKFILES.find((candidate) =>
        files.some((file) => file.name === candidate.name)
      );

      if (expected === undefined) {
        expect(result).toEqual({ selected: { type: 'none' }, warnings: [] });
        return;
      }

      expect(result.selected).toMatchObject({
        name: expected.name,
        content: expected.content,
      });
      expect(result.warnings).toHaveLength(files.length > 1 ? 1 : 0);
    }
  );

  it('returns none when no recognized lockfile exists', () => {
    expect(
      selectLockfile([
        { name: 'package.json', content: '{}' },
        { name: 'npm-shrinkwrap.json', content: '{}' },
      ])
    ).toEqual({ selected: { type: 'none' }, warnings: [] });
  });

  it('returns one deterministic warning with selected and ignored names in precedence order', () => {
    const result = selectLockfile([LOCKFILES[2], LOCKFILES[0], LOCKFILES[1]]);

    expect(result.warnings).toEqual([
      {
        code: 'multiple-lockfiles',
        message:
          'Multiple lockfiles found. Selected pnpm-lock.yaml; ignored package-lock.json, yarn.lock.',
        source: 'lockfile',
        selected: 'pnpm-lock.yaml',
        ignored: ['package-lock.json', 'yarn.lock'],
      },
    ]);
  });

  it('handles duplicate same-name inputs independently of caller order', () => {
    const first = { name: 'package-lock.json', content: 'z-content' };
    const second = { name: 'package-lock.json', content: 'a-content' };

    expect(selectLockfile([first, second])).toEqual(selectLockfile([second, first]));
    expect(selectLockfile([first, second])).toEqual({
      selected: { type: 'npm', name: 'package-lock.json', content: 'a-content' },
      warnings: [],
    });
  });

  it('counts lockfile formats rather than duplicate same-name inputs in warnings', () => {
    const result = selectLockfile([
      { name: 'package-lock.json', content: 'z-content' },
      { name: 'yarn.lock', content: '# yarn lockfile v1' },
      { name: 'package-lock.json', content: 'a-content' },
    ]);

    expect(result.warnings).toEqual([
      expect.objectContaining({
        selected: 'package-lock.json',
        ignored: ['yarn.lock'],
      }),
    ]);
  });

  it('distinguishes Yarn Classic from Yarn Berry by the root metadata marker', () => {
    expect(selectLockfile([{ name: 'yarn.lock', content: '# yarn lockfile v1\n' }]).selected).toEqual(
      {
        type: 'yarn-classic',
        name: 'yarn.lock',
        content: '# yarn lockfile v1\n',
      }
    );

    const berryContent = '__metadata:\n  version: 8\n\n"lodash@npm:^4.17.0":\n  version: 4.17.21\n';
    expect(selectLockfile([{ name: 'yarn.lock', content: berryContent }]).selected).toEqual({
      type: 'yarn-berry',
      name: 'yarn.lock',
      content: berryContent,
    });
  });

  it('does not treat an indented metadata-like dependency key as a Berry marker', () => {
    const content = '"example@^1.0.0":\n  __metadata:\n  version "1.0.0"\n';

    expect(selectLockfile([{ name: 'yarn.lock', content }]).selected).toMatchObject({
      type: 'yarn-classic',
    });
  });

  it('leaves the input array and file objects unchanged', () => {
    const pnpm = Object.freeze({ name: 'pnpm-lock.yaml', content: 'lockfileVersion: 9' });
    const npm = Object.freeze({ name: 'package-lock.json', content: '{"lockfileVersion":3}' });
    const files = Object.freeze([npm, pnpm]);
    const before = JSON.stringify(files);

    selectLockfile(files);

    expect(JSON.stringify(files)).toBe(before);
    expect(files).toEqual([npm, pnpm]);
  });
});

describe('selector-aware lockfile contracts', () => {
  it('requires direct dependency identity and returns a structured resolution', () => {
    const resolver: DirectLockfileResolver = {
      resolve(dependency): LockResolution {
        return dependency.name === 'lodash' && dependency.range === '^4.17.0' && dependency.kind === 'prod'
          ? { status: 'resolved', version: '4.17.21' }
          : { status: 'absent' };
      },
    };

    expect(resolver.resolve({ name: 'lodash', range: '^4.17.0', kind: 'prod' })).toEqual({
      status: 'resolved',
      version: '4.17.21',
    });
  });
});

describe('legacy lockfile compatibility', () => {
  it('uses deterministic precedence in detectLockfileType', () => {
    expect(detectLockfileType([LOCKFILES[2], LOCKFILES[1], LOCKFILES[0]])).toBe('pnpm');
    expect(detectLockfileType([LOCKFILES[2], LOCKFILES[1]])).toBe('npm');
    expect(detectLockfileType([LOCKFILES[2]])).toBe('yarn');
    expect(detectLockfileType([])).toBe('none');
  });

  it('maps both Yarn formats to the legacy yarn parser type', () => {
    expect(detectLockfileType([{ name: 'yarn.lock', content: '# yarn lockfile v1' }])).toBe('yarn');
    expect(detectLockfileType([{ name: 'yarn.lock', content: '__metadata:\n  version: 8' }])).toBe(
      'yarn'
    );
  });
});
