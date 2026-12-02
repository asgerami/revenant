import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  needsRawMedia,
  parseJsonFileContent,
  parseRawFileContent,
  parseRepositoryVisibility,
  parseRootListing,
} from './contents-parser.js';

const dir = join(__dirname, '../../../../../fixtures/github/contents');
const fx = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as { code: string }).code;
  }
  return 'none';
};

describe('contents parser', () => {
  it('reads repository visibility', () => {
    expect(parseRepositoryVisibility(fx('repo-public.json')).isPrivate).toBe(false);
    expect(parseRepositoryVisibility(fx('repo-private.json')).isPrivate).toBe(true);
    expect(codeOf(() => parseRepositoryVisibility({}))).toBe('github-malformed-response');
  });

  it('keeps only recognized root files', () => {
    const entries = parseRootListing(fx('root-listing.json'));
    expect(entries.map((e) => e.name)).toEqual(['package.json', 'package-lock.json', 'yarn.lock']);
    expect(needsRawMedia(entries[1]!)).toBe(true);
    expect(needsRawMedia(entries[0]!)).toBe(false);
  });

  it('rejects malformed, symlink, submodule and oversized entries', () => {
    expect(codeOf(() => parseRootListing(fx('malformed-listing.json')))).toBe('github-malformed-response');
    expect(codeOf(() => parseRootListing(fx('symlink-listing.json')))).toBe('github-unsafe-entry');
    expect(codeOf(() => parseRootListing(fx('submodule-listing.json')))).toBe('github-unsafe-entry');
    expect(codeOf(() => parseRootListing(fx('oversized-manifest-listing.json')))).toBe('github-file-too-large');
    expect(codeOf(() => parseRootListing(fx('oversized-lockfile-listing.json')))).toBe('github-file-too-large');
    expect(codeOf(() => parseRootListing([{ name: 'yarn.lock', type: 'file', size: -1, sha: 'x' }]))).toBe(
      'github-malformed-response'
    );
  });

  it('decodes base64 file content and checks size', () => {
    const entry = parseRootListing(fx('root-listing.json'))[0]!;
    expect(parseJsonFileContent(fx('package-json-file.json'), entry)).toContain('"lodash"');
    expect(codeOf(() => parseJsonFileContent(fx('malformed-file.json'), entry))).toBe('github-malformed-response');
    expect(codeOf(() => parseJsonFileContent({ ...(fx('package-json-file.json') as object), size: 1 }, entry))).toBe(
      'github-malformed-response'
    );
    expect(codeOf(() => parseJsonFileContent({ ...(fx('package-json-file.json') as object), type: 'symlink' }, entry))).toBe(
      'github-unsafe-entry'
    );
    expect(
      codeOf(() => parseJsonFileContent({ ...(fx('package-json-file.json') as object), content: '!!!!' }, entry))
    ).toBe('github-malformed-response');
  });

  it('fails on invalid UTF-8', () => {
    const entry = { name: 'yarn.lock' as const, sha: 's', size: 2 };
    const bad = Buffer.from([0xc3, 0x28]).toString('base64');
    expect(codeOf(() => parseJsonFileContent({ type: 'file', encoding: 'base64', size: 2, content: bad }, entry))).toBe(
      'github-malformed-response'
    );
    expect(codeOf(() => parseRawFileContent(new Uint8Array([0xc3, 0x28]), entry))).toBe('github-malformed-response');
  });

  it('validates raw bodies against listing size and limits', () => {
    const entry = { name: 'package-lock.json' as const, sha: 's', size: 3 };
    expect(parseRawFileContent(new TextEncoder().encode('abc'), entry)).toBe('abc');
    expect(codeOf(() => parseRawFileContent(new TextEncoder().encode('ab'), entry))).toBe('github-malformed-response');
    expect(codeOf(() => parseRawFileContent(new Uint8Array(10 * 1024 * 1024 + 1), entry))).toBe('github-file-too-large');
  });
});
