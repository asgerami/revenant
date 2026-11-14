import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { ManifestModule } from 'module-replacements';
import {
  buildE18eIndex,
  lookupE18e,
  getE18eMapping,
  isValidNpmName,
  type E18eRawManifests,
} from './parser.js';

function loadManifests(): E18eRawManifests {
  const path = join(process.cwd(), '../../fixtures/e18e/manifests-subset.json');
  const fixture = JSON.parse(readFileSync(path, 'utf-8'));
  return fixture.manifests as E18eRawManifests;
}

const emptyManifest = (): ManifestModule => ({ mappings: {}, replacements: {} });

describe('e18e parser (fixture subset of module-replacements 3.4.0)', () => {
  const index = buildE18eIndex(loadManifests());

  it('returns the e18e signal for a preferred mapping with mixed entry types', () => {
    expect(lookupE18e(index, 'request')).toEqual({
      kind: 'preferred',
      replacements: ['fetch', 'ofetch', 'ky'],
    });
    const mapping = getE18eMapping(index, 'request');
    expect(mapping?.manifest).toBe('preferred');
    expect(mapping?.entries.map((e) => e.type)).toEqual(['native', 'documented', 'documented']);
  });

  it('maps manifests to signal kinds', () => {
    expect(lookupE18e(index, 'object-assign')).toEqual({
      kind: 'native',
      replacements: ['Object.assign'],
    });
    expect(lookupE18e(index, 'is-number')).toEqual({
      kind: 'micro',
      replacements: ['snippet::is-number'],
    });
  });

  it('returns null for a package in no manifest', () => {
    expect(lookupE18e(index, 'lodash')).toBeNull();
    expect(getE18eMapping(index, 'lodash')).toBeNull();
  });

  describe('URL resolution', () => {
    it('resolves an e18e descriptor on the mapping', () => {
      expect(getE18eMapping(index, 'request')?.docsUrl).toBe(
        'https://e18e.dev/docs/replacements/fetch'
      );
    });

    it('resolves an mdn descriptor', () => {
      const fetchEntry = getE18eMapping(index, 'request')?.entries[0];
      expect(fetchEntry).toMatchObject({
        type: 'native',
        id: 'fetch',
        docsUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
      });
    });

    it('resolves a node descriptor: read-pkg lists node:fs', () => {
      const entry = getE18eMapping(index, 'read-pkg')?.entries.find((e) => e.id === 'node:fs');
      expect(entry).toEqual({
        type: 'documented',
        id: 'node:fs',
        replacementModule: 'node:fs',
        docsUrl: 'https://nodejs.org/api/fs.html',
      });
    });

    it('keeps a plain string URL unchanged: bcrypt keeps the Bun docs URL', () => {
      const entry = getE18eMapping(index, 'bcrypt')?.entries.find(
        (e) => e.id === 'Bun.CryptoHasher'
      );
      expect(entry?.docsUrl).toBe('https://bun.com/docs/runtime/hashing');
    });

    it('gives null for an entry without a URL', () => {
      const entry = getE18eMapping(index, 'request')?.entries.find((e) => e.id === 'ofetch');
      expect(entry).toEqual({
        type: 'documented',
        id: 'ofetch',
        replacementModule: 'ofetch',
        docsUrl: null,
      });
      expect(getE18eMapping(index, 'object-assign')?.docsUrl).toBeNull();
    });
  });

  describe('entry translation', () => {
    it('normalizes native engines and description', () => {
      const entry = getE18eMapping(index, 'object-assign')?.entries[0];
      expect(entry?.type).toBe('native');
      if (entry?.type !== 'native') return;
      expect(entry.description).toBe(
        '`Object.assign`, or if deep clones are needed, use `structuredClone`'
      );
      expect(entry.docsUrl).toBe(
        'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/assign'
      );
      expect(entry.engines.length).toBe(16);
      for (const e of entry.engines) {
        expect(typeof e.engine).toBe('string');
        expect(e.maxVersion === null || typeof e.maxVersion === 'string').toBe(true);
        expect(e.minVersion === null || typeof e.minVersion === 'string').toBe(true);
      }
      const leftPad = getE18eMapping(index, 'left-pad')?.entries[0];
      expect(leftPad).toMatchObject({ type: 'native', description: null });
    });

    it('translates removal and simple entries', () => {
      expect(getE18eMapping(index, 'es6-shim')?.entries).toEqual([
        {
          type: 'removal',
          id: 'es6-shim',
          description: 'Every modern environment has support for ES6/ES2015 APIs.',
          docsUrl: null,
        },
      ]);
      expect(getE18eMapping(index, 'is-number')?.entries).toEqual([
        {
          type: 'simple',
          id: 'snippet::is-number',
          description: 'You can use `typeof` to check if a value is a number.',
          example: 'typeof value === "number"',
          docsUrl: null,
        },
      ]);
    });
  });

  describe('manifest precedence and per-manifest resolution', () => {
    it('uses the first manifest that maps a name (preferred, native, micro-utilities)', () => {
      const raw = loadManifests();
      raw.native.mappings['request'] = {
        type: 'module',
        moduleName: 'request',
        replacements: ['Object.assign'],
      };
      raw.microUtilities.mappings['object-assign'] = {
        type: 'module',
        moduleName: 'object-assign',
        replacements: ['snippet::is-number'],
      };
      const idx = buildE18eIndex(raw);
      expect(lookupE18e(idx, 'request')?.kind).toBe('preferred');
      expect(lookupE18e(idx, 'object-assign')).toEqual({
        kind: 'native',
        replacements: ['Object.assign'],
      });
    });

    it('resolves a shared ID in the manifest that holds the mapping', () => {
      const raw = loadManifests();
      raw.native.replacements['fetch'] = {
        id: 'fetch',
        type: 'native',
        description: 'native manifest fetch',
        url: 'https://example.com/native-fetch',
      };
      raw.native.mappings['cross-fetch'] = {
        type: 'module',
        moduleName: 'cross-fetch',
        replacements: ['fetch'],
      };
      const idx = buildE18eIndex(raw);
      expect(getE18eMapping(idx, 'cross-fetch')?.entries[0]).toMatchObject({
        description: 'native manifest fetch',
        docsUrl: 'https://example.com/native-fetch',
      });
      expect(getE18eMapping(idx, 'request')?.entries[0]).toMatchObject({
        description: null,
        docsUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
      });
    });

    it('does not resolve an ID that exists only in another manifest', () => {
      const raw: E18eRawManifests = {
        preferred: emptyManifest(),
        native: loadManifests().native,
        microUtilities: {
          mappings: {
            foo: { type: 'module', moduleName: 'foo', replacements: ['Object.assign'] },
          },
          replacements: {},
        },
      };
      expect(lookupE18e(buildE18eIndex(raw), 'foo')).toEqual({ kind: 'micro', replacements: [] });
    });

    it('skips dangling IDs and unknown entry types, keeping the rest in order', () => {
      const raw = loadManifests();
      raw.preferred.mappings['request']!.replacements = ['fetch', 'missing', 'ofetch', 'weird', 'ky'];
      raw.preferred.replacements['weird'] = {
        id: 'weird',
        type: 'mystery',
      } as unknown as ManifestModule['replacements'][string];
      const idx = buildE18eIndex(raw);
      expect(lookupE18e(idx, 'request')?.replacements).toEqual(['fetch', 'ofetch', 'ky']);
      expect(getE18eMapping(idx, 'request')?.entries.map((e) => e.id)).toEqual([
        'fetch',
        'ofetch',
        'ky',
      ]);
    });

    it('does not resolve inherited object properties as IDs', () => {
      const raw: E18eRawManifests = {
        preferred: {
          mappings: {
            foo: { type: 'module', moduleName: 'foo', replacements: ['toString', 'constructor'] },
          },
          replacements: {},
        },
        native: emptyManifest(),
        microUtilities: emptyManifest(),
      };
      expect(lookupE18e(buildE18eIndex(raw), 'foo')).toEqual({
        kind: 'preferred',
        replacements: [],
      });
    });

    it('leaves the raw manifests unchanged and returns fresh signal arrays', () => {
      const raw = loadManifests();
      const snapshot = structuredClone(raw);
      const idx = buildE18eIndex(raw);
      expect(raw).toEqual(snapshot);
      const signal = lookupE18e(idx, 'request');
      signal?.replacements.push('mutated');
      expect(lookupE18e(idx, 'request')?.replacements).toEqual(['fetch', 'ofetch', 'ky']);
    });
  });
});

describe('isValidNpmName', () => {
  it.each(['@npmcli/fs', 'day.js', 'ofetch', 'date-fns', '@jridgewell/sourcemap-codec', 'a~b'])(
    'accepts %s',
    (name) => {
      expect(isValidNpmName(name)).toBe(true);
    }
  );

  it.each([
    'Teleport',
    'node:fs',
    '.hidden',
    '_private',
    '',
    '@scope',
    '@/name',
    '@scope/',
    '@.scope/name',
    '@scope/_name',
    '@scope/a/b',
    'has space',
    'Bun.CryptoHasher',
  ])('rejects %j', (name) => {
    expect(isValidNpmName(name)).toBe(false);
  });

  it('accepts 214 characters and rejects 215', () => {
    expect(isValidNpmName('a'.repeat(214))).toBe(true);
    expect(isValidNpmName('a'.repeat(215))).toBe(false);
    expect(isValidNpmName(`@s/${'a'.repeat(212)}`)).toBe(false);
  });
});
