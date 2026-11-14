/**
 * Sanity checks for the prescriber subject generators: forced states hold,
 * every state is reachable, and the shares later properties rely on are
 * meaningful (e18e mappings, parseable deprecation candidates, upgrades,
 * all three fixedVersion kinds).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify } from '../classifier/index.js';
import { DOCUMENTED_MODULE_POOL } from '../sources/e18e/arbitraries.js';
import { getE18eMapping, isValidNpmName, lookupE18e } from '../sources/e18e/parser.js';
import type { LifecycleState } from '../types.js';
import {
  ALL_STATES,
  eligibleSubjectArb,
  fixedVersionKind,
  healthySubjectArb,
  NAME_POOL,
  parseableFixedVersionArb,
  subjectArb,
  subjectVulnArb,
  unparseableFixedVersionArb,
  fakeFetcher,
  fetcherScenarioArb,
  scenarioLookup,
  type FetcherScenario,
  type Subject,
} from './arbitraries.js';
import { nowArb } from '../classifier/arbitraries.js';
import { parseDeprecationMessage } from './deprecation-parser.js';
import { ELIGIBLE_STATES, planPrescriptions } from './plan.js';
import { parseSemver } from '../utils/semver.js';

const SAMPLES = 500;
const SEED = 20240611;

function sample<T>(arb: fc.Arbitrary<T>): T[] {
  return fc.sample(arb, { seed: SEED, numRuns: SAMPLES });
}

function stateOf(s: Subject): LifecycleState {
  return classify(s.signals, s.now).state;
}

function countStates(subjects: Subject[]): Record<LifecycleState, number> {
  const counts = { ALIVE: 0, DORMANT: 0, DYING: 0, DEAD: 0, ZOMBIE: 0 };
  for (const s of subjects) counts[stateOf(s)] += 1;
  return counts;
}

function share(subjects: Subject[], test: (s: Subject) => boolean): number {
  return subjects.filter(test).length / subjects.length;
}

function hasMessageCandidate(s: Subject): boolean {
  const msg = s.signals.deprecatedMessage;
  return msg !== null && parseDeprecationMessage(msg, s.signals.name).length > 0;
}

describe('prescriber arbitraries', () => {
  const all = sample(subjectArb);
  const eligible = sample(eligibleSubjectArb);
  const healthy = sample(healthySubjectArb);

  it('eligibleSubjectArb always classifies DEAD, ZOMBIE, or DYING, and reaches each', () => {
    const counts = countStates(eligible);
    for (const s of eligible) expect(ELIGIBLE_STATES.has(stateOf(s))).toBe(true);
    expect(counts.DEAD).toBeGreaterThan(0);
    expect(counts.ZOMBIE).toBeGreaterThan(0);
    expect(counts.DYING).toBeGreaterThan(0);
  });

  it('healthySubjectArb always classifies ALIVE or DORMANT, and reaches both', () => {
    const counts = countStates(healthy);
    for (const s of healthy) expect(['ALIVE', 'DORMANT']).toContain(stateOf(s));
    expect(counts.ALIVE).toBeGreaterThan(0);
    expect(counts.DORMANT).toBeGreaterThan(0);
  });

  it('subjectArb reaches all five states', () => {
    const counts = countStates(all);
    for (const state of ALL_STATES) expect(counts[state]).toBeGreaterThan(0);
  });

  it('a meaningful share of subjects have an e18e mapping and a deprecation candidate', () => {
    const mapped = share(all, (s) => getE18eMapping(s.index, s.signals.name) !== null);
    const mappedWithEntries = share(
      all,
      (s) => (getE18eMapping(s.index, s.signals.name)?.entries.length ?? 0) > 0
    );
    const deadOrZombie = eligible.filter((s) => stateOf(s) !== 'DYING');
    const withCandidate = share(deadOrZombie, hasMessageCandidate);
    const withCandidates = share(eligible, (s) => {
      return planPrescriptions(s.signals, s.now, s.index).candidates.length > 0;
    });
    const dyingWithUpgrade = share(
      eligible.filter((s) => stateOf(s) === 'DYING'),
      (s) => planPrescriptions(s.signals, s.now, s.index).upgrade !== null
    );
    expect(mapped).toBeGreaterThan(0.5);
    expect(mappedWithEntries).toBeGreaterThan(0.3);
    expect(withCandidate).toBeGreaterThan(0.3);
    expect(withCandidates).toBeGreaterThan(0.3);
    expect(dyingWithUpgrade).toBeGreaterThan(0.2);
  });

  it('signals.e18e matches the index, and every npm candidate is in NAME_POOL', () => {
    const pool = new Set(NAME_POOL);
    for (const name of DOCUMENTED_MODULE_POOL) {
      if (!name.startsWith('node:') && isValidNpmName(name)) expect(pool.has(name)).toBe(true);
    }
    for (const s of [...all, ...eligible]) {
      expect(s.signals.e18e).toEqual(lookupE18e(s.index, s.signals.name));
      for (const c of planPrescriptions(s.signals, s.now, s.index).candidates) {
        expect(pool.has(c.packageName)).toBe(true);
      }
    }
  });

  it('vulnerabilities include all three fixedVersion kinds and keep fixedVersion ⇒ hasFix', () => {
    const vulns = [
      ...sample(subjectVulnArb),
      ...[...all, ...eligible, ...healthy].flatMap((s) => s.signals.vulns),
    ];
    const kinds = { null: 0, parseable: 0, unparseable: 0 };
    for (const v of vulns) {
      kinds[fixedVersionKind(v)] += 1;
      if (v.fixedVersion !== null) expect(v.hasFix).toBe(true);
    }
    expect(kinds.null).toBeGreaterThan(0);
    expect(kinds.parseable).toBeGreaterThan(0);
    expect(kinds.unparseable).toBeGreaterThan(0);
  });

  it('fixed version generators match parseSemver', () => {
    for (const v of sample(parseableFixedVersionArb)) expect(parseSemver(v)).not.toBeNull();
    for (const v of sample(unparseableFixedVersionArb)) expect(parseSemver(v)).toBeNull();
  });
});

describe('prescriber fetcher scenarios', () => {
  const scenarios = sample(
    nowArb.chain((now) => fetcherScenarioArb(now).map((scenario) => ({ now, scenario })))
  );

  it('every mode and every lookup kind appears', () => {
    const modes = { map: 0, throw: 0, reject: 0 };
    const kinds = { found: 0, 'not-found': 0, error: 0, missing: 0 };
    for (const { scenario } of scenarios) {
      modes[scenario.mode] += 1;
      expect(Object.keys(scenario.lookups)).toEqual([...NAME_POOL]);
      for (const name of NAME_POOL) kinds[scenarioLookup(scenario, name).status] += 1;
    }
    for (const n of Object.values(modes)) expect(n).toBeGreaterThan(0);
    for (const n of Object.values(kinds)) expect(n).toBeGreaterThan(0);
  });

  it('found signals carry the looked-up name and are both DEAD/ZOMBIE and not', () => {
    let dead = 0;
    let found = 0;
    for (const { now, scenario } of scenarios) {
      for (const name of NAME_POOL) {
        const lookup = scenarioLookup(scenario, name);
        if (lookup.status !== 'found') continue;
        found += 1;
        expect(lookup.signals.name).toBe(name);
        expect(lookup.signals.fetchedAt.getTime()).toBe(now.getTime());
        const state = classify(lookup.signals, now).state;
        if (state === 'DEAD' || state === 'ZOMBIE') dead += 1;
      }
    }
    expect(dead / found).toBeGreaterThan(0.3);
    expect(dead / found).toBeLessThan(0.7);
  });

  function scenarioWithMode(mode: FetcherScenario['mode']): FetcherScenario {
    const hit = scenarios.find(({ scenario }) => scenario.mode === mode);
    if (hit === undefined) throw new Error(`no ${mode} scenario in the sample`);
    return hit.scenario;
  }

  it('map mode answers the requested non-missing names and records a copy of each call', async () => {
    const scenario = scenarioWithMode('map');
    const fetcher = fakeFetcher(scenario);
    const names = ['ky', 'not-in-pool', ...NAME_POOL];
    const result = await fetcher.lookup(names);
    names.push('mutated-after-call');
    await fetcher.lookup(['ofetch']);

    expect(fetcher.calls).toEqual([['ky', 'not-in-pool', ...NAME_POOL], ['ofetch']]);
    expect(result.has('not-in-pool')).toBe(false);
    for (const name of NAME_POOL) {
      const expected = scenarioLookup(scenario, name);
      if (expected.status === 'missing') expect(result.has(name)).toBe(false);
      else expect(result.get(name)).toEqual(expected);
    }
  });

  it('throw mode throws synchronously and reject mode returns a rejected promise', async () => {
    const throwing = scenarioWithMode('throw');
    const thrower = fakeFetcher(throwing);
    expect(() => thrower.lookup(['ky'])).toThrow(throwing.errorMessage);
    expect(thrower.calls).toEqual([['ky']]);

    const rejecting = scenarioWithMode('reject');
    const rejecter = fakeFetcher(rejecting);
    const pending = rejecter.lookup(['ky', 'luxon']);
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toThrow(rejecting.errorMessage);
    expect(rejecter.calls).toEqual([['ky', 'luxon']]);
  });
});
