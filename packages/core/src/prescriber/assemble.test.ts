import { describe, it, expect } from 'vitest';
import type {
  LifecycleState,
  LifecycleVerdict,
  NpmPrescription,
  UpgradePrescription,
} from '../types.js';
import { assemblePrescriptions, compareNpmPrescriptions, KIND_ORDER } from './assemble.js';
import type { DirectPrescription, NpmCandidate, PrescriptionPlan } from './plan.js';
import type { CandidateOutcome } from './resolve.js';

function verdict(state: LifecycleState, score: number): LifecycleVerdict {
  return { state, score, reasons: [], epitaph: '' };
}

function plan(overrides: Partial<PrescriptionPlan> = {}): PrescriptionPlan {
  return {
    packageName: 'old-pkg',
    state: 'DEAD',
    upgrade: null,
    direct: [],
    candidates: [],
    ...overrides,
  };
}

function candidate(packageName: string, docsUrl: string | null = null): NpmCandidate {
  return { packageName, source: 'e18e-preferred', docsUrl };
}

function classified(
  packageName: string,
  state: LifecycleState,
  score: number,
  weeklyDownloads: number | null,
  version = '1.0.0'
): CandidateOutcome {
  return {
    packageName,
    status: 'classified',
    version,
    verdict: verdict(state, score),
    weeklyDownloads,
  };
}

const UPGRADE: UpgradePrescription = {
  kind: 'upgrade',
  source: 'osv',
  toVersion: '4.17.21',
  fixes: ['GHSA-35jh-r3h4-6jhm'],
  unfixed: [],
  reason: 'Upgrade to 4.17.21 to fix 1 known vulnerability: GHSA-35jh-r3h4-6jhm.',
};

const NATIVE: DirectPrescription = {
  kind: 'native',
  source: 'e18e-preferred',
  api: 'fetch',
  description: null,
  docsUrl: null,
  engines: [],
  reason: 'e18e (preferred) lists the built-in fetch as a replacement.',
};

const REMOVAL: DirectPrescription = {
  kind: 'removal',
  source: 'e18e-preferred',
  description: 'Not needed anymore.',
  docsUrl: null,
  reason: 'e18e (preferred) says old-pkg is no longer needed: Not needed anymore.',
};

function npmNames(result: ReturnType<typeof assemblePrescriptions>): string[] {
  return result.prescriptions
    .filter((p): p is NpmPrescription => p.kind === 'npm')
    .map((p) => p.packageName);
}

describe('KIND_ORDER', () => {
  it('lists the kinds in the decided order', () => {
    expect(KIND_ORDER).toEqual(['upgrade', 'removal', 'native', 'snippet', 'npm', 'fork']);
  });
});

describe('assemblePrescriptions', () => {
  it('returns nothing for ineligible plans', () => {
    for (const state of ['ALIVE', 'DORMANT'] as const) {
      expect(assemblePrescriptions(plan({ state }), [])).toEqual({
        packageName: 'old-pkg',
        state,
        prescriptions: [],
        rejected: [],
        complete: true,
      });
    }
  });

  it('builds an npm prescription with the design reason text', () => {
    const result = assemblePrescriptions(
      plan({ candidates: [candidate('ky', 'https://e18e.dev/docs/replacements/fetch')] }),
      [classified('ky', 'ALIVE', 100, 3_000_000, '1.8.1')]
    );
    expect(result.prescriptions).toEqual([
      {
        kind: 'npm',
        source: 'e18e-preferred',
        packageName: 'ky',
        version: '1.8.1',
        verdict: verdict('ALIVE', 100),
        weeklyDownloads: 3_000_000,
        docsUrl: 'https://e18e.dev/docs/replacements/fetch',
        reason: 'e18e (preferred) suggests ky. ky@1.8.1 is ALIVE with a health score of 100/100.',
      },
    ]);
    expect(result.complete).toBe(true);
  });

  it('rejects DEAD and ZOMBIE candidates, keeps DYING and DORMANT ones', () => {
    const result = assemblePrescriptions(
      plan({
        candidates: [candidate('a'), candidate('b'), candidate('c'), candidate('d')],
      }),
      [
        classified('a', 'DEAD', 0, 10, '2.0.0'),
        classified('b', 'ZOMBIE', 5, 10, '3.1.0'),
        classified('c', 'DYING', 40, 10),
        classified('d', 'DORMANT', 70, 10),
      ]
    );
    expect(npmNames(result)).toEqual(['d', 'c']);
    expect(result.rejected).toEqual([
      { packageName: 'a', source: 'e18e-preferred', reason: 'dead', detail: 'a@2.0.0 is DEAD (score 0/100)' },
      { packageName: 'b', source: 'e18e-preferred', reason: 'dead', detail: 'b@3.1.0 is ZOMBIE (score 5/100)' },
    ]);
    expect(result.complete).toBe(true);
  });

  it('rejects not-found as not-on-npm and failed or missing lookups as lookup-failed', () => {
    const result = assemblePrescriptions(
      plan({ candidates: [candidate('day.js'), candidate('luxon'), candidate('date-fns')] }),
      [
        { packageName: 'day.js', status: 'not-found' },
        { packageName: 'luxon', status: 'lookup-failed', message: 'timeout after 10000ms' },
      ]
    );
    expect(result.rejected.map((r) => [r.packageName, r.reason, r.detail])).toEqual([
      ['day.js', 'not-on-npm', 'day.js does not exist on the npm registry'],
      ['luxon', 'lookup-failed', 'timeout after 10000ms'],
      ['date-fns', 'lookup-failed', 'No lookup result for date-fns'],
    ]);
    expect(result.complete).toBe(false);
  });

  it('is complete when rejections are only not-on-npm or dead', () => {
    const result = assemblePrescriptions(
      plan({ candidates: [candidate('a'), candidate('b')] }),
      [{ packageName: 'a', status: 'not-found' }, classified('b', 'DEAD', 0, null)]
    );
    expect(result.complete).toBe(true);
  });

  describe('npm ranking', () => {
    it('orders by score descending first', () => {
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('low'), candidate('high')] }),
        [classified('low', 'DYING', 40, 9_000_000), classified('high', 'ALIVE', 100, 1)]
      );
      expect(npmNames(result)).toEqual(['high', 'low']);
    });

    it('breaks equal scores by weekly downloads descending', () => {
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('ky'), candidate('ofetch')] }),
        [classified('ky', 'ALIVE', 100, 3_000_000), classified('ofetch', 'ALIVE', 100, 5_000_000)]
      );
      expect(npmNames(result)).toEqual(['ofetch', 'ky']);
    });

    it('breaks equal scores and downloads by name in code-unit order', () => {
      // Code units: "-" (45) < "1" (49) < letters, and a prefix sorts first.
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('b'), candidate('a-b'), candidate('a1'), candidate('a')] }),
        [
          classified('b', 'ALIVE', 90, 10),
          classified('a-b', 'ALIVE', 90, 10),
          classified('a1', 'ALIVE', 90, 10),
          classified('a', 'ALIVE', 90, 10),
        ]
      );
      expect(npmNames(result)).toEqual(['a', 'a-b', 'a1', 'b']);
    });

    it('puts unknown downloads after every known value', () => {
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('unknown'), candidate('zero'), candidate('also-unknown')] }),
        [
          classified('unknown', 'ALIVE', 100, null),
          classified('zero', 'ALIVE', 100, 0),
          classified('also-unknown', 'ALIVE', 100, null),
        ]
      );
      expect(npmNames(result)).toEqual(['zero', 'also-unknown', 'unknown']);
    });

    it('compareNpmPrescriptions uses < on names, not localeCompare', () => {
      const make = (packageName: string) =>
        ({
          kind: 'npm',
          source: 'e18e-preferred',
          packageName,
          version: '1.0.0',
          verdict: verdict('ALIVE', 100),
          weeklyDownloads: 1,
          docsUrl: null,
          reason: 'r',
        }) satisfies NpmPrescription;
      // localeCompare would put "a" before "B"; code units put "B" (66) first.
      expect(compareNpmPrescriptions(make('B'), make('a'))).toBeLessThan(0);
      expect(compareNpmPrescriptions(make('a'), make('a'))).toBe(0);
    });

    it('includes each npm name at most once', () => {
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('ky'), { ...candidate('ky'), source: 'deprecation-message' }] }),
        [classified('ky', 'ALIVE', 100, 1)]
      );
      expect(npmNames(result)).toEqual(['ky']);
      expect(result.prescriptions[0]).toMatchObject({ source: 'e18e-preferred' });
    });
  });

  it('puts an upgrade first, then direct prescriptions grouped by kind, then npm', () => {
    const snippet: DirectPrescription = {
      kind: 'snippet',
      source: 'e18e-micro',
      description: 'Use typeof.',
      example: 'typeof value === "number"',
      docsUrl: null,
      reason: 'e18e (micro-utilities) lists a short code replacement: Use typeof.',
    };
    const native2: DirectPrescription = { ...NATIVE, api: 'URL' };
    const result = assemblePrescriptions(
      plan({
        state: 'DYING',
        upgrade: UPGRADE,
        direct: [NATIVE, snippet, REMOVAL, native2],
        candidates: [candidate('ky')],
      }),
      [classified('ky', 'ALIVE', 100, 1)]
    );
    expect(result.prescriptions[0]).toBe(UPGRADE);
    expect(result.prescriptions.map((p) => p.kind)).toEqual([
      'upgrade',
      'removal',
      'native',
      'native',
      'snippet',
      'npm',
    ]);
    // Stable within a kind: planner order of the two native entries is kept.
    expect(result.prescriptions.filter((p) => p.kind === 'native')).toEqual([NATIVE, native2]);
  });

  describe('fork fallback', () => {
    it('says "No known replacement yet" when nothing applies', () => {
      const result = assemblePrescriptions(plan(), []);
      expect(result.prescriptions).toEqual([
        {
          kind: 'fork',
          source: 'fallback',
          cause: 'none-found',
          message: 'No known replacement yet',
          reason:
            'No known replacement yet. Fork old-pkg, apply the fix in your fork, ' +
            'and depend on the fork until a maintained replacement exists.',
        },
      ]);
      expect(result.complete).toBe(true);
    });

    it('uses none-found when every candidate is dead or not on npm', () => {
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('a'), candidate('b')] }),
        [classified('a', 'ZOMBIE', 10, 1), { packageName: 'b', status: 'not-found' }]
      );
      expect(result.prescriptions).toHaveLength(1);
      expect(result.prescriptions[0]).toMatchObject({ kind: 'fork', cause: 'none-found' });
    });

    it('says candidates could not be checked when a lookup failed', () => {
      const result = assemblePrescriptions(
        plan({ candidates: [candidate('a'), candidate('b'), candidate('c')] }),
        [
          { packageName: 'a', status: 'lookup-failed', message: 'HTTP 503' },
          classified('b', 'DEAD', 0, 1),
          { packageName: 'c', status: 'lookup-failed', message: 'timeout' },
        ]
      );
      expect(result.prescriptions).toEqual([
        {
          kind: 'fork',
          source: 'fallback',
          cause: 'lookup-failed',
          message: 'Replacement candidates could not be checked',
          reason:
            'Replacement candidates (a, c) could not be checked. Fork old-pkg, apply the fix ' +
            'in your fork, and depend on the fork, or scan again later.',
        },
      ]);
      expect(result.complete).toBe(false);
    });

    it('names the package and the fork-and-patch steps in both causes', () => {
      const none = assemblePrescriptions(plan({ packageName: 'left-pad' }), []);
      const failed = assemblePrescriptions(
        plan({ packageName: 'left-pad', candidates: [candidate('x')] }),
        []
      );
      for (const result of [none, failed]) {
        const { reason } = result.prescriptions[0]!;
        expect(reason).toContain('Fork left-pad');
        expect(reason).toContain('apply the fix in your fork');
        expect(reason).toContain('depend on the fork');
      }
    });

    it('is omitted when another prescription remains, even with failed lookups', () => {
      const result = assemblePrescriptions(
        plan({ direct: [REMOVAL], candidates: [candidate('a')] }),
        [{ packageName: 'a', status: 'lookup-failed', message: 'HTTP 500' }]
      );
      expect(result.prescriptions.map((p) => p.kind)).toEqual(['removal']);
      expect(result.complete).toBe(false);
    });
  });

  it('leaves its inputs unchanged', () => {
    const input = plan({
      state: 'DYING',
      upgrade: UPGRADE,
      direct: [NATIVE, REMOVAL],
      candidates: [candidate('b'), candidate('a')],
    });
    const outcomes = [classified('b', 'ALIVE', 50, 1), classified('a', 'ALIVE', 90, 1)];
    const before = structuredClone({ input, outcomes });
    assemblePrescriptions(input, outcomes);
    expect({ input, outcomes }).toEqual(before);
  });
});
