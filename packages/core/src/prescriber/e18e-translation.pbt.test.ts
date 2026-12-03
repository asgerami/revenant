import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { planPrescriptions } from './plan';
import { parseDeprecationMessage } from './deprecation-parser';
import { eligibleSubjectArb, healthySubjectArb, type Subject } from './arbitraries';
import { getE18eMapping, isValidNpmName, type E18eManifestName } from '../sources/e18e/parser';
import type { NpmCandidateSource } from '../types';

// Feature: prescriber, Property 10: e18e entries translate by entry type

/** Requirement 3.8: source tag per manifest, written from the spec. */
const EXPECTED_SOURCE: Record<E18eManifestName, 'e18e-preferred' | 'e18e-native' | 'e18e-micro'> = {
  preferred: 'e18e-preferred',
  native: 'e18e-native',
  'micro-utilities': 'e18e-micro',
};

/** A direct prescription without its reason text (reasons are checked separately). */
type ExpectedDirect =
  | {
      kind: 'native';
      source: string;
      api: string;
      description: string | null;
      docsUrl: string | null;
      engines: { engine: string; minVersion: string | null; maxVersion: string | null }[];
    }
  | { kind: 'removal'; source: string; description: string; docsUrl: string | null }
  | {
      kind: 'snippet';
      source: string;
      description: string;
      example: string | null;
      docsUrl: string | null;
    };

interface ExpectedCandidate {
  packageName: string;
  source: NpmCandidateSource;
  docsUrl: string | null;
}

interface Expected {
  direct: ExpectedDirect[];
  candidates: ExpectedCandidate[];
}

/**
 * Independent oracle for Requirements 3.1–3.8, 4.13, 4.14. Reads the subject's
 * mapping with `getE18eMapping` and the message names with the public
 * `parseDeprecationMessage`; no plan internals.
 */
function expectedTranslation({ signals, index }: Subject): Expected {
  const direct: ExpectedDirect[] = [];
  const raw: ExpectedCandidate[] = [];
  const mapping = getE18eMapping(index, signals.name);

  if (mapping !== null) {
    const source = EXPECTED_SOURCE[mapping.manifest];
    for (const entry of mapping.entries) {
      // Requirement 3.7: entry URL, else mapping URL, else null.
      const docsUrl = entry.docsUrl ?? mapping.docsUrl ?? null;
      if (entry.type === 'documented') {
        const module = entry.replacementModule;
        if (module === signals.name) continue;
        const isNpm = !module.startsWith('node:') && isValidNpmName(module);
        if (isNpm) {
          raw.push({ packageName: module, source, docsUrl });
        } else {
          direct.push({ kind: 'native', source, api: module, description: null, docsUrl, engines: [] });
        }
      } else if (entry.type === 'native') {
        direct.push({
          kind: 'native',
          source,
          api: entry.id,
          description: entry.description ?? null,
          docsUrl,
          engines: entry.engines,
        });
      } else if (entry.type === 'removal') {
        direct.push({ kind: 'removal', source, description: entry.description, docsUrl });
      } else {
        direct.push({
          kind: 'snippet',
          source,
          description: entry.description,
          example: entry.example ?? null,
          docsUrl,
        });
      }
    }
  }

  if (signals.deprecatedMessage !== null) {
    for (const name of parseDeprecationMessage(signals.deprecatedMessage, signals.name)) {
      raw.push({ packageName: name, source: 'deprecation-message', docsUrl: null });
    }
  }

  // Requirement 4.14: first proposer wins (e18e before the deprecation message).
  const candidates: ExpectedCandidate[] = [];
  for (const c of raw) {
    if (!candidates.some((k) => k.packageName === c.packageName)) candidates.push(c);
  }
  return { direct, candidates };
}

describe('Property 10: e18e entries translate by entry type', () => {
  /**
   * **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.13, 4.14**
   */
  it('translates every resolved entry, in mapping order, and de-duplicates candidates', () => {
    const seen = {
      mapped: 0,
      npmCandidate: 0,
      documentedNative: 0,
      native: 0,
      removal: 0,
      snippet: 0,
      mappingUrlFallback: 0,
      messageCandidate: 0,
      dedupedAgainstE18e: 0,
    };

    fc.assert(
      fc.property(eligibleSubjectArb, (subject) => {
        const { signals, now, index } = subject;
        const plan = planPrescriptions(signals, now, index);
        const expected = expectedTranslation(subject);

        // Direct prescriptions: same kinds, fields, and order as the mapping.
        const direct = plan.direct.map(({ reason, ...rest }) => {
          expect(typeof reason).toBe('string');
          expect(reason.length).toBeGreaterThan(0);
          return rest;
        });
        expect(direct).toEqual(expected.direct);

        // Candidates: e18e first, then the message, unique by name, first source kept.
        expect(plan.candidates).toEqual(expected.candidates);
        const names = plan.candidates.map((c) => c.packageName);
        expect(new Set(names).size).toBe(names.length);

        // Coverage bookkeeping.
        const mapping = getE18eMapping(index, signals.name);
        if (mapping !== null && mapping.entries.length > 0) seen.mapped++;
        for (const e of mapping?.entries ?? []) {
          if (e.type === 'documented') {
            const npm = !e.replacementModule.startsWith('node:') && isValidNpmName(e.replacementModule);
            if (!npm && e.replacementModule !== signals.name) seen.documentedNative++;
          } else if (e.type === 'native') seen.native++;
          else if (e.type === 'removal') seen.removal++;
          else seen.snippet++;
        }
        if (expected.candidates.some((c) => c.source !== 'deprecation-message')) seen.npmCandidate++;
        if (expected.candidates.some((c) => c.source === 'deprecation-message')) seen.messageCandidate++;
        if (mapping !== null && mapping.docsUrl !== null && mapping.entries.some((e) => e.docsUrl === null)) {
          seen.mappingUrlFallback++;
        }
        if (signals.deprecatedMessage !== null) {
          const fromMessage = parseDeprecationMessage(signals.deprecatedMessage, signals.name);
          const e18eNames = new Set(
            expected.candidates.filter((c) => c.source !== 'deprecation-message').map((c) => c.packageName)
          );
          if (fromMessage.some((n) => e18eNames.has(n))) seen.dedupedAgainstE18e++;
        }
      }),
      { numRuns: 1500, seed: 20261202 }
    );

    // The generators must reach every branch the property describes.
    expect(seen.mapped).toBeGreaterThan(50);
    expect(seen.npmCandidate).toBeGreaterThan(0);
    expect(seen.documentedNative).toBeGreaterThan(0);
    expect(seen.native).toBeGreaterThan(0);
    expect(seen.removal).toBeGreaterThan(0);
    expect(seen.snippet).toBeGreaterThan(0);
    expect(seen.mappingUrlFallback).toBeGreaterThan(0);
    expect(seen.messageCandidate).toBeGreaterThan(0);
    expect(seen.dedupedAgainstE18e).toBeGreaterThan(0);
  }, 30_000);

  /**
   * **Validates: Requirements 3.1**
   *
   * Only eligible packages are translated: ALIVE and DORMANT subjects get an
   * empty plan even when the index maps their name.
   */
  it('returns an empty plan for ineligible subjects', () => {
    fc.assert(
      fc.property(healthySubjectArb, ({ signals, now, index }) => {
        const plan = planPrescriptions(signals, now, index);
        expect(plan.upgrade).toBeNull();
        expect(plan.direct).toEqual([]);
        expect(plan.candidates).toEqual([]);
        expect(plan.packageName).toBe(signals.name);
      }),
      { numRuns: 200 }
    );
  });
});
