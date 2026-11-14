import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseDownloads, parseDownloadsResponse } from './parser.js';

function loadFixture(name: string): any {
  const fixturePath = join(process.cwd(), '../../fixtures', `${name}.json`);
  const content = readFileSync(fixturePath, 'utf-8');
  return JSON.parse(content);
}

describe('npm downloads parser', () => {
  describe('parseDownloads', () => {
    it('should parse download count', () => {
      const fixture = loadFixture('lodash@4.17.21');
      const downloads = fixture.downloads.downloads;

      const result = parseDownloads(downloads);

      expect(result.weeklyDownloads).toBe(45000000);
    });

    it('should handle null downloads', () => {
      const result = parseDownloads(null);

      expect(result.weeklyDownloads).toBeNull();
    });

    it('should handle zero downloads', () => {
      const result = parseDownloads(0);

      expect(result.weeklyDownloads).toBe(0);
    });
  });

  describe('parseDownloadsResponse', () => {
    it('reads the single-package shape (recorded request@2.88.2 response)', () => {
      const fixture = loadFixture('request@2.88.2');

      const result = parseDownloadsResponse(fixture.downloads, ['request']);

      expect(result.get('request')).toBe(13611429);
      expect(result.size).toBe(1);
    });

    it('rejects a single-package body naming a different package', () => {
      const fixture = loadFixture('request@2.88.2');

      expect(() => parseDownloadsResponse(fixture.downloads, ['lodash'])).toThrow();
    });

    it('reads the bulk shape keyed by package name', () => {
      const body = {
        request: { downloads: 13611429, start: '2026-11-06', end: '2026-11-12', package: 'request' },
        lodash: { downloads: 45000000, start: '2026-11-06', end: '2026-11-12', package: 'lodash' },
      };

      const result = parseDownloadsResponse(body, ['request', 'lodash']);

      expect(result.get('request')).toBe(13611429);
      expect(result.get('lodash')).toBe(45000000);
    });

    it('maps a null bulk entry to 0, like the single endpoint 404', () => {
      const body = {
        request: { downloads: 13611429, start: '2026-11-06', end: '2026-11-12', package: 'request' },
        'no-such-pkg-xyz': null,
      };

      const result = parseDownloadsResponse(body, ['request', 'no-such-pkg-xyz']);

      expect(result.get('no-such-pkg-xyz')).toBe(0);
      expect(parseDownloads(result.get('no-such-pkg-xyz') ?? null).weeklyDownloads).toBe(0);
    });

    it('throws on an unrecognized body', () => {
      expect(() => parseDownloadsResponse(null, ['request'])).toThrow();
      expect(() => parseDownloadsResponse([], ['request'])).toThrow();
    });
  });
});
