import { describe, it, expect } from 'vitest';
import { classify } from '../classifier/index.js';
import { loadE18eIndex } from '../sources/e18e/fetcher.js';
import { lookupE18e } from '../sources/e18e/parser.js';
import * as root from '../index.js';
import type { PackageSignals } from '../types.js';
import { fakeFetcher, type FetcherScenario, type ScenarioLookup } from './arbitraries.js';
import { assemblePrescriptions } from './assemble.js';
import {
  createNpmCandidateFetcher,
  parseDeprecationMessage,
  planPrescriptions,
  prescribe,
  resolveCandidates,
} from './index.js';
import { createNpmCandidateFetcher as createFetcherDirect } from './npm-candidate-fetcher.js';

const NOW = new Date('2025-06-01T00:00:00Z');
const RECENT = new Date('2025-05-01T00:00:00Z');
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

function mapScenario(lookups: Record<string, ScenarioLookup>): FetcherScenario {
  return { mode: 'map', lookups, errorMessage: '' };
}

/** A healthy, ALIVE candidate found on npm. */
function found(name: string, version: string, weeklyDownloads: number): ScenarioLookup {
  return {
    status: 'found',
    signals: signals({ name, resolvedVersion: version, weeklyDownloads }),
  };
}

/** A candidate found on npm but deprecated, so DEAD or ZOMBIE. */
function deprecated(name: string, version: string, weeklyDownloads: number): ScenarioLookup {
  return {
    status: 'found',
    signals: signals({
      name,
      resolvedVersion: version,
      weeklyDownloads,
      deprecatedMessage: `${name} is deprecated`,
    }),
  };
}

// DYING: one vulnerability with no fixed version, so no upgrade prescription.
const moment = signals({
  name: 'moment',
  resolvedVersion: '2.29.1',
  weeklyDownloads: 20_000_000,
  vulns: [{ id: 'GHSA-test-moment', severity: 'HIGH', hasFix: false, fixedVersion: null }],
});

// Not in e18e; candidates come only from the real deprecation message.
const nodeSass = signals({
  name: 'node-sass',
  resolvedVersion: '9.0.0',
  weeklyDownloads: 1_500_000,
  deprecatedMessage: 'Node Sass is no longer supported. Please use `sass` or `sass-embedded` instead.',
});

describe('prescribe', () => {
  it('moment: rejects day.js as not-on-npm and keeps date-fns and luxon', async () => {
    expect(planPrescriptions(moment, NOW, index).candidates.map((c) => c.packageName)).toEqual([
      'day.js',
      'date-fns',
      'luxon',
    ]);
    const dateFns = found('date-fns', '4.1.0', 30_000_000);
    const luxon = found('luxon', '3.6.1', 10_000_000);
    const fetcher = fakeFetcher(
      mapScenario({ 'day.js': { status: 'not-found' }, 'date-fns': dateFns, luxon })
    );

    const result = await prescribe(moment, NOW, { index, fetcher });

    expect(fetcher.calls).toEqual([['day.js', 'date-fns', 'luxon']]);
    expect(result.packageName).toBe('moment');
    expect(result.state).toBe('DYING');
    expect(result.state).toBe(classify(moment, NOW).state);
    expect(result.complete).toBe(true);
    expect(result.rejected).toEqual([
      expect.objectContaining({ packageName: 'day.js', reason: 'not-on-npm' }),
    ]);

    // Native Date and Temporal come before the npm packages (kind order).
    expect(result.prescriptions.map((p) => p.kind)).toEqual(['native', 'native', 'npm', 'npm']);
    const npm = result.prescriptions.filter((p) => p.kind === 'npm');
    expect(npm.map((p) => p.packageName)).toEqual(['date-fns', 'luxon']);
    // Candidates are classified with the same `now` (Requirement 11.2).
    if (dateFns.status !== 'found') throw new Error('unreachable');
    expect(npm[0]?.verdict).toEqual(classify(dateFns.signals, NOW));
    expect(npm[0]?.version).toBe('4.1.0');
    expect(result.prescriptions.some((p) => p.kind === 'fork')).toBe(false);
  });

  it('all candidates DEAD: falls back to fork with "No known replacement yet"', async () => {
    const fetcher = fakeFetcher(
      mapScenario({
        sass: deprecated('sass', '1.89.0', 50),
        'sass-embedded': deprecated('sass-embedded', '1.89.0', 500_000),
      })
    );

    const result = await prescribe(nodeSass, NOW, { index, fetcher });

    expect(fetcher.calls).toEqual([['sass', 'sass-embedded']]);
    expect(result.state).toBe('ZOMBIE');
    expect(result.complete).toBe(true);
    expect(result.rejected.map((r) => [r.packageName, r.reason])).toEqual([
      ['sass', 'dead'],
      ['sass-embedded', 'dead'],
    ]);
    expect(result.prescriptions).toHaveLength(1);
    expect(result.prescriptions[0]).toMatchObject({
      kind: 'fork',
      source: 'fallback',
      cause: 'none-found',
      message: 'No known replacement yet',
    });
    expect(result.prescriptions[0]?.reason).toContain('Fork node-sass');
  });

  it('throwing fetcher: resolves with fork cause lookup-failed and complete false', async () => {
    const fetcher = fakeFetcher({ mode: 'throw', lookups: {}, errorMessage: 'fetch failed' });

    const result = await prescribe(nodeSass, NOW, { index, fetcher });

    expect(fetcher.calls).toHaveLength(1);
    expect(result.complete).toBe(false);
    expect(result.rejected.map((r) => [r.packageName, r.reason])).toEqual([
      ['sass', 'lookup-failed'],
      ['sass-embedded', 'lookup-failed'],
    ]);
    expect(result.prescriptions).toHaveLength(1);
    expect(result.prescriptions[0]).toMatchObject({
      kind: 'fork',
      cause: 'lookup-failed',
      message: 'Replacement candidates could not be checked',
    });
  });

  it('healthy package: no prescriptions and no fetcher call, even when e18e maps it', async () => {
    const request = signals({ name: 'request', resolvedVersion: '2.88.2' });
    const fetcher = fakeFetcher(mapScenario({}));

    const result = await prescribe(request, NOW, { index, fetcher });

    expect(result).toEqual({
      packageName: 'request',
      state: 'ALIVE',
      prescriptions: [],
      rejected: [],
      complete: true,
    });
    expect(fetcher.calls).toEqual([]);
  });

  it('eligible package with no candidates skips the fetcher', async () => {
    // left-pad maps to a native replacement only.
    const leftPad = signals({ name: 'left-pad', deprecatedMessage: 'use String.prototype.padStart()' });
    const fetcher = fakeFetcher(mapScenario({}));

    const result = await prescribe(leftPad, NOW, { index, fetcher });

    expect(fetcher.calls).toEqual([]);
    expect(result.prescriptions).toEqual([
      expect.objectContaining({ kind: 'native', api: 'String.prototype.padStart' }),
    ]);
  });
});

describe('public exports', () => {
  it('re-exports the stage functions from prescriber/index', () => {
    expect(typeof planPrescriptions).toBe('function');
    expect(typeof resolveCandidates).toBe('function');
    expect(typeof assemblePrescriptions).toBe('function');
    expect(typeof parseDeprecationMessage).toBe('function');
    expect(createNpmCandidateFetcher).toBe(createFetcherDirect);
  });

  it('resolves prescriber, fetcher factory, e18e loader, and lookup from the package root', async () => {
    expect(root.prescribe).toBe(prescribe);
    expect(root.createNpmCandidateFetcher).toBe(createFetcherDirect);
    expect(root.loadE18eIndex).toBe(loadE18eIndex);
    expect(root.lookupE18e).toBe(lookupE18e);
    expect(root.planPrescriptions).toBe(planPrescriptions);
    expect(root.resolveCandidates).toBe(resolveCandidates);
    expect(root.assemblePrescriptions).toBe(assemblePrescriptions);

    const result = await root.prescribe(moment, NOW, {
      index: root.loadE18eIndex(),
      fetcher: fakeFetcher({ mode: 'reject', lookups: {}, errorMessage: 'down' }),
    });
    expect(result.complete).toBe(false);
  });
});
