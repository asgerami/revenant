import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDownloadsCache, fetchNpmDownloadsBulk } from './fetcher.js';

const PREFIX = 'https://api.npmjs.org/downloads/point/last-week/';

const requestFixture = JSON.parse(
  readFileSync(join(process.cwd(), '../../fixtures', 'request@2.88.2.json'), 'utf-8')
) as { downloads: { downloads: number; start: string; end: string; package: string } };

function point(name: string, downloads: number) {
  return { downloads, start: '2026-11-06', end: '2026-11-12', package: name };
}

/** Mimics the npm API: one name gets the single shape, several get the bulk map. */
function npmDownloadsApi(input: string | URL | Request): Response {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(PREFIX)) throw new Error(`Unexpected fetch in test: ${url}`);
  const names = url.slice(PREFIX.length).split(',');
  const countFor = (name: string) =>
    name === 'request' ? requestFixture.downloads.downloads : name.length;

  const single = names.length === 1 ? names[0]! : null;
  const body =
    single === 'request'
      ? requestFixture.downloads
      : single !== null
        ? point(single, countFor(single))
        : Object.fromEntries(
            names.map((n) => [n, n === 'missing-pkg' ? null : point(n, countFor(n))])
          );
  return new Response(JSON.stringify(body), { status: 200 });
}

describe('fetchNpmDownloadsBulk', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearDownloadsCache();
    fetchMock = vi.fn(async (input: string | URL | Request) => npmDownloadsApi(input));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearDownloadsCache();
  });

  it('reads the single-package shape for a one-name request', async () => {
    const result = await fetchNpmDownloadsBulk(['request']);

    expect(result.get('request')).toBe(13611429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the bulk shape and maps a null entry to 0', async () => {
    const result = await fetchNpmDownloadsBulk(['request', 'missing-pkg', 'lodash']);

    expect(result.get('request')).toBe(13611429);
    expect(result.get('lodash')).toBe('lodash'.length);
    expect(result.get('missing-pkg')).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('handles a trailing chunk of exactly one name after splitting at 128', async () => {
    const names = Array.from({ length: 128 }, (_, i) => `pkg-${i}`).concat('request');

    const result = await fetchNpmDownloadsBulk(names);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.get('request')).toBe(13611429);
    expect(result.get('pkg-0')).toBe('pkg-0'.length);
    expect(result.size).toBe(129);
  });
});
