import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { KnownUrl, ManifestModule } from 'module-replacements';
import {
  buildE18eIndex,
  getE18eMapping,
  lookupE18e,
  type E18eEntry,
  type E18eManifestName,
  type E18eMapping,
  type E18eRawManifests,
} from './parser.js';
import {
  E18E_PACKAGE_NAME_POOL,
  E18E_REPLACEMENT_ID_POOL,
  PROTOTYPE_KEYS,
  rawManifestsArb,
} from './arbitraries.js';

// Feature: prescriber, Property 11: e18e index lookup resolves within the owning manifest

/** Names to look up: every pool name, plus names no manifest maps (some inherited from Object.prototype). */
const LOOKUP_NAMES: readonly string[] = [
  ...new Set([...E18E_PACKAGE_NAME_POOL, ...PROTOTYPE_KEYS, 'lodash', 'Request', '']),
];

// ---------------------------------------------------------------------------
// Reference model, written independently of parser.ts
// ---------------------------------------------------------------------------

const MANIFEST_ORDER: readonly [E18eManifestName, keyof E18eRawManifests][] = [
  ['preferred', 'preferred'],
  ['native', 'native'],
  ['micro-utilities', 'microUtilities'],
];

const KIND: Record<E18eManifestName, 'preferred' | 'native' | 'micro'> = {
  preferred: 'preferred',
  native: 'native',
  'micro-utilities': 'micro',
};

/** Own enumerable keys only; inherited names such as `toString` never count. */
function ownKey(obj: object, key: string): boolean {
  return Object.keys(obj).includes(key);
}

function refUrl(url: KnownUrl | undefined): string | null {
  if (url === undefined) return null;
  if (typeof url === 'string') return url;
  const prefix = {
    mdn: 'https://developer.mozilla.org/en-US/docs/',
    node: 'https://nodejs.org/',
    e18e: 'https://e18e.dev/docs/replacements/',
  }[url.type];
  return prefix + url.id;
}

/** Translates a raw entry, or returns null for an unknown type. Raw is read loosely on purpose. */
function refEntry(raw: Record<string, unknown>): E18eEntry | null {
  const id = raw['id'] as string;
  const docsUrl = refUrl(raw['url'] as KnownUrl | undefined);
  const opt = (k: string): string | null => (raw[k] === undefined ? null : (raw[k] as string));
  if (raw['type'] === 'documented') {
    return { type: 'documented', id, replacementModule: raw['replacementModule'] as string, docsUrl };
  }
  if (raw['type'] === 'native') {
    const engines = (raw['engines'] as Record<string, string | undefined>[] | undefined) ?? [];
    return {
      type: 'native',
      id,
      description: opt('description'),
      docsUrl,
      engines: engines.map((e) => ({
        engine: e['engine'] as string,
        minVersion: e['minVersion'] ?? null,
        maxVersion: e['maxVersion'] ?? null,
      })),
    };
  }
  if (raw['type'] === 'removal') {
    return { type: 'removal', id, description: raw['description'] as string, docsUrl };
  }
  if (raw['type'] === 'simple') {
    return {
      type: 'simple',
      id,
      description: raw['description'] as string,
      example: opt('example'),
      docsUrl,
    };
  }
  return null;
}

function refMapping(raw: E18eRawManifests, packageName: string): E18eMapping | null {
  const owner = MANIFEST_ORDER.find(([, key]) => ownKey(raw[key].mappings, packageName));
  if (owner === undefined) return null;
  const [manifest, key] = owner;
  const module: ManifestModule = raw[key];
  const mapping = Object.entries(module.mappings).find(([name]) => name === packageName)![1];
  const table = new Map(Object.entries(module.replacements));

  const replacementIds: string[] = [];
  const entries: E18eEntry[] = [];
  for (const id of mapping.replacements) {
    const rawEntry = table.get(id);
    if (rawEntry === undefined) continue;
    const entry = refEntry(rawEntry as unknown as Record<string, unknown>);
    if (entry === null) continue;
    replacementIds.push(id);
    entries.push(entry);
  }
  return { packageName, manifest, docsUrl: refUrl(mapping.url), replacementIds, entries };
}

// ---------------------------------------------------------------------------

describe('Property 11: e18e index lookup resolves within the owning manifest', () => {
  /**
   * **Validates: Requirements 2.3, 2.4, 2.5, 2.6, 2.7, 2.8**
   *
   * For any three raw manifests, lookupE18e returns null for unmapped names;
   * otherwise `kind` is the first manifest (preferred, native, micro-utilities)
   * that maps the name and `replacements` are that mapping's IDs, in order,
   * filtered to IDs that exist in the same manifest with a known type; each
   * resolved entry comes from that manifest's own table.
   */
  it('matches the reference model for every lookup name', () => {
    fc.assert(
      fc.property(rawManifestsArb, (raw) => {
        const index = buildE18eIndex(raw);
        for (const name of LOOKUP_NAMES) {
          const expected = refMapping(raw, name);
          expect(getE18eMapping(index, name)).toStrictEqual(expected);
          expect(lookupE18e(index, name)).toStrictEqual(
            expected === null
              ? null
              : { kind: KIND[expected.manifest], replacements: expected.replacementIds }
          );
        }
      }),
      { numRuns: 300 }
    );
  });

  it('generator covers collisions, dangling and prototype IDs, and unknown types', () => {
    const counts = {
      nameInTwoManifests: 0,
      idInTwoTablesDiffering: 0,
      danglingId: 0,
      danglingPrototypeId: 0,
      ownPrototypeId: 0,
      unknownType: 0,
      unresolvedName: 0,
    };
    const keys = ['preferred', 'native', 'microUtilities'] as const;
    for (const raw of fc.sample(rawManifestsArb, { numRuns: 500, seed: 11 })) {
      const mods = keys.map((k) => raw[k]);
      if (E18E_PACKAGE_NAME_POOL.some((n) => mods.filter((m) => ownKey(m.mappings, n)).length > 1)) {
        counts.nameInTwoManifests++;
      }
      if (
        E18E_REPLACEMENT_ID_POOL.some((id) => {
          const present = mods.filter((m) => ownKey(m.replacements, id));
          return present.some(
            (m) => JSON.stringify(m.replacements[id]) !== JSON.stringify(present[0]!.replacements[id])
          );
        })
      ) {
        counts.idInTwoTablesDiffering++;
      }
      const refs = mods.flatMap((m) =>
        Object.values(m.mappings).flatMap((mp) => mp.replacements.map((id) => ({ m, id })))
      );
      if (refs.some(({ m, id }) => !ownKey(m.replacements, id))) counts.danglingId++;
      if (refs.some(({ m, id }) => PROTOTYPE_KEYS.includes(id) && !ownKey(m.replacements, id))) {
        counts.danglingPrototypeId++;
      }
      if (refs.some(({ m, id }) => PROTOTYPE_KEYS.includes(id) && ownKey(m.replacements, id))) {
        counts.ownPrototypeId++;
      }
      if (
        mods.some((m) =>
          Object.values(m.replacements).some(
            (r) => !['documented', 'native', 'removal', 'simple'].includes(r.type)
          )
        )
      ) {
        counts.unknownType++;
      }
      if (E18E_PACKAGE_NAME_POOL.some((n) => mods.every((m) => !ownKey(m.mappings, n)))) {
        counts.unresolvedName++;
      }
    }
    for (const [label, count] of Object.entries(counts)) {
      expect(count, label).toBeGreaterThan(0);
    }
  });
});
