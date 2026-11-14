import { describe, expect, it } from 'vitest';
import {
  microUtilsReplacements,
  nativeReplacements,
  preferredReplacements,
} from 'module-replacements';
import { loadE18eIndex } from './fetcher.js';
import { getE18eMapping, lookupE18e } from './parser.js';

describe('loadE18eIndex (installed module-replacements manifests)', () => {
  it('loads every mapping of the three manifests into the index', () => {
    expect(Object.keys(preferredReplacements.mappings)).toHaveLength(473);
    expect(Object.keys(nativeReplacements.mappings)).toHaveLength(320);
    expect(Object.keys(microUtilsReplacements.mappings)).toHaveLength(150);

    const counts = { preferred: 0, native: 0, 'micro-utilities': 0 };
    for (const mapping of loadE18eIndex().mappings.values()) {
      counts[mapping.manifest] += 1;
    }
    expect(counts).toEqual({ preferred: 473, native: 320, 'micro-utilities': 150 });
  });

  it('maps request to the preferred manifest', () => {
    expect(lookupE18e(loadE18eIndex(), 'request')).toEqual({
      kind: 'preferred',
      replacements: ['fetch', 'ofetch', 'ky'],
    });
  });

  it('maps object-assign to the native Object.assign with its MDN URL', () => {
    const index = loadE18eIndex();
    expect(lookupE18e(index, 'object-assign')).toEqual({
      kind: 'native',
      replacements: ['Object.assign'],
    });
    const entry = getE18eMapping(index, 'object-assign')?.entries[0];
    expect(entry?.type).toBe('native');
    expect(entry?.docsUrl).toBe(
      'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/assign'
    );
  });

  it('maps is-number to the micro-utilities snippet with its example', () => {
    const index = loadE18eIndex();
    expect(lookupE18e(index, 'is-number')).toEqual({
      kind: 'micro',
      replacements: ['snippet::is-number'],
    });
    const entry = getE18eMapping(index, 'is-number')?.entries[0];
    expect(entry?.type).toBe('simple');
    expect(entry?.type === 'simple' ? entry.example : undefined).toBe('typeof value === "number"');
  });

  it('returns the same index object on every call', () => {
    expect(loadE18eIndex()).toBe(loadE18eIndex());
  });
});
