import { describe, it, expect } from 'vitest';
import { classify } from '../classifier/index.js';
import { loadE18eIndex } from '../sources/e18e/fetcher.js';
import type { PackageSignals } from '../types.js';
import { planPrescriptions } from './plan.js';

const NOW = new Date('2025-06-01T00:00:00Z');
const RECENT = new Date('2025-05-01T00:00:00Z');
const STALE = new Date('2020-01-01T00:00:00Z');
const index = loadE18eIndex();

function signals(overrides: Partial<PackageSignals>): PackageSignals {
  return {
    name: 'some-package',
    resolvedVersion: '1.0.0',
    deprecatedMessage: null,
    lastPublishAt: RECENT,
    repoUrl: null,
    repoStatus: 'ok',
    lastCommitAt: RECENT,
    weeklyDownloads: 1_000,
    vulns: [],
    e18e: null,
    fetchedAt: NOW,
    ...overrides,
  };
}

const archived = (name: string): PackageSignals =>
  signals({ name, repoStatus: 'archived', lastPublishAt: STALE, lastCommitAt: STALE });

describe('planPrescriptions', () => {
  it('request (ZOMBIE) gives native fetch and candidates ofetch, ky with the mapping docs URL', () => {
    const subject = signals({
      name: 'request',
      resolvedVersion: '2.88.2',
      deprecatedMessage:
        'request has been deprecated, see https://github.com/request/request/issues/3142',
      weeklyDownloads: 15_000_000,
    });
    const plan = planPrescriptions(subject, NOW, index);

    expect(plan.state).toBe('ZOMBIE');
    expect(plan.upgrade).toBeNull();
    expect(plan.direct).toHaveLength(1);
    const fetchRx = plan.direct[0];
    expect(fetchRx).toMatchObject({
      kind: 'native',
      source: 'e18e-preferred',
      api: 'fetch',
      description: null,
      docsUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
      reason: 'e18e (preferred) lists the built-in fetch as a replacement.',
    });
    expect(fetchRx?.kind === 'native' && fetchRx.engines).toContainEqual({
      engine: 'nodejs',
      minVersion: '18.0.0',
      maxVersion: null,
    });
    expect(plan.candidates).toEqual([
      { packageName: 'ofetch', source: 'e18e-preferred', docsUrl: 'https://e18e.dev/docs/replacements/fetch' },
      { packageName: 'ky', source: 'e18e-preferred', docsUrl: 'https://e18e.dev/docs/replacements/fetch' },
    ]);
  });

  it('portal-vue gives native Teleport (non-npm documented entry, D6)', () => {
    const plan = planPrescriptions(archived('portal-vue'), NOW, index);

    expect(plan.state).toBe('DEAD');
    expect(plan.candidates).toEqual([]);
    expect(plan.direct).toEqual([
      {
        kind: 'native',
        source: 'e18e-preferred',
        api: 'Teleport',
        description: null,
        docsUrl: 'https://e18e.dev/docs/replacements/portal-vue',
        engines: [],
        reason: 'e18e (preferred) lists the built-in Teleport as a replacement.',
      },
    ]);
  });

  it('read-pkg gives candidate pkg-types and native node:fs with its own docs URL', () => {
    const plan = planPrescriptions(archived('read-pkg'), NOW, index);

    expect(plan.candidates).toEqual([
      {
        packageName: 'pkg-types',
        source: 'e18e-preferred',
        docsUrl: 'https://e18e.dev/docs/replacements/read-pkg',
      },
    ]);
    expect(plan.direct).toMatchObject([
      { kind: 'native', api: 'node:fs', docsUrl: 'https://nodejs.org/api/fs.html' },
    ]);
  });

  it('es6-shim gives a removal', () => {
    const plan = planPrescriptions(archived('es6-shim'), NOW, index);

    expect(plan.direct).toEqual([
      {
        kind: 'removal',
        source: 'e18e-native',
        description: 'Every modern environment has support for ES6/ES2015 APIs.',
        docsUrl: null,
        reason:
          'e18e (native) says es6-shim is no longer needed: Every modern environment has support for ES6/ES2015 APIs.',
      },
    ]);
    expect(plan.candidates).toEqual([]);
  });

  it('is-number gives a snippet from micro-utilities', () => {
    const plan = planPrescriptions(archived('is-number'), NOW, index);

    expect(plan.direct).toHaveLength(1);
    expect(plan.direct[0]).toMatchObject({
      kind: 'snippet',
      source: 'e18e-micro',
      example: 'typeof value === "number"',
    });
    expect(plan.direct[0]?.reason).toMatch(/^e18e \(micro-utilities\) lists a short code replacement: /);
  });

  it('DYING lodash@4.17.20 with fixedVersion 4.17.21 gives an upgrade to 4.17.21', () => {
    const subject = signals({
      name: 'lodash',
      resolvedVersion: '4.17.20',
      lastPublishAt: STALE,
      lastCommitAt: STALE,
      vulns: [{ id: 'GHSA-35jh-r3h4-6jhm', severity: 'HIGH', hasFix: true, fixedVersion: '4.17.21' }],
    });
    expect(classify(subject, NOW).state).toBe('DYING');

    const plan = planPrescriptions(subject, NOW, index);
    expect(plan.state).toBe('DYING');
    expect(plan.upgrade).toEqual({
      kind: 'upgrade',
      source: 'osv',
      toVersion: '4.17.21',
      fixes: ['GHSA-35jh-r3h4-6jhm'],
      unfixed: [],
      reason: 'Upgrade to 4.17.21 to fix 1 known vulnerability: GHSA-35jh-r3h4-6jhm.',
    });
  });

  it('upgrade targets the highest parseable fixed version and lists the rest as unfixed', () => {
    const subject = signals({
      lastCommitAt: STALE,
      vulns: [
        { id: 'A', severity: 'LOW', hasFix: true, fixedVersion: '1.2.0' },
        { id: 'B', severity: 'HIGH', hasFix: false, fixedVersion: null },
        { id: 'C', severity: 'LOW', hasFix: true, fixedVersion: '1.10.0' },
        { id: 'D', severity: 'LOW', hasFix: true, fixedVersion: 'not-a-version' },
      ],
    });
    const plan = planPrescriptions(subject, NOW, index);

    expect(plan.state).toBe('DYING');
    expect(plan.upgrade).toMatchObject({ toVersion: '1.10.0', fixes: ['A', 'C'], unfixed: ['B', 'D'] });
    expect(plan.upgrade?.reason).toBe(
      'Upgrade to 1.10.0 to fix 2 known vulnerabilities: A, C. 2 remain without a fix: B, D.'
    );
  });

  it('omits the upgrade for DEAD packages even when a fixed version exists', () => {
    const subject = {
      ...archived('lodash'),
      vulns: [{ id: 'X', severity: 'HIGH' as const, hasFix: true, fixedVersion: '4.17.21' }],
    };
    const plan = planPrescriptions(subject, NOW, index);
    expect(plan.state).toBe('DEAD');
    expect(plan.upgrade).toBeNull();
  });

  it('adds deprecation-message candidates and keeps the e18e source for repeated names', () => {
    const subject = signals({
      name: 'request',
      deprecatedMessage: 'Deprecated. Please use `ky` or got instead.',
      weeklyDownloads: 10,
    });
    const plan = planPrescriptions(subject, NOW, index);

    expect(plan.state).toBe('DEAD');
    expect(plan.candidates.map((c) => [c.packageName, c.source])).toEqual([
      ['ofetch', 'e18e-preferred'],
      ['ky', 'e18e-preferred'],
      ['got', 'deprecation-message'],
    ]);
    expect(plan.candidates[2]?.docsUrl).toBeNull();
  });

  it('an ALIVE package gives an empty plan, even when e18e maps it', () => {
    const subject = signals({ name: 'request' });
    const plan = planPrescriptions(subject, NOW, index);

    expect(plan).toEqual({
      packageName: 'request',
      state: 'ALIVE',
      upgrade: null,
      direct: [],
      candidates: [],
    });
  });

  it('does not modify its inputs', () => {
    const subject = signals({
      name: 'request',
      deprecatedMessage: 'use ky',
      lastCommitAt: STALE,
      vulns: [{ id: 'A', severity: 'LOW', hasFix: true, fixedVersion: '3.0.0' }],
    });
    const before = structuredClone(subject);
    const mappingBefore = structuredClone(index.mappings.get('request'));

    const plan = planPrescriptions(subject, NOW, index);
    const native = plan.direct.find((d) => d.kind === 'native');
    if (native?.kind === 'native') native.engines.push({ engine: 'x', minVersion: null, maxVersion: null });

    expect(subject).toEqual(before);
    expect(index.mappings.get('request')).toEqual(mappingBefore);
  });
});
