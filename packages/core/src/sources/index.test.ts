import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllCaches,
  clearDownloadsCache,
  clearGitHubCache,
  clearNpmCache,
  clearOSVCache,
  fetchPackageSignals,
  loadE18eIndex,
  lookupE18e,
} from './index.js';

interface RequestFixture {
  npm: { metadata: unknown; latest: unknown };
  downloads: unknown;
  github: { data: { repository: unknown } };
  osv: { vulns: Array<{ id: string }> };
}

const fixture = JSON.parse(
  readFileSync(join(process.cwd(), '../../fixtures', 'request@2.88.2.json'), 'utf-8')
) as RequestFixture;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Routes every request fetchPackageSignals makes to the recorded fixture.
 * The fixture's OSV section holds full records (recorded from /v1/query), so
 * querybatch returns ID-only stubs and GET /v1/vulns/{id} returns the full record.
 */
function routeToFixture(input: string | URL | Request): Response {
  const url = urlOf(input);
  const vulnsById = new Map(fixture.osv.vulns.map((v) => [v.id, v]));

  if (url === 'https://registry.npmjs.org/request') return json(fixture.npm.metadata);
  if (url === 'https://registry.npmjs.org/request/latest') return json(fixture.npm.latest);
  if (url === 'https://api.npmjs.org/downloads/point/last-week/request') {
    return json(fixture.downloads);
  }
  if (url === 'https://api.github.com/graphql') {
    // The fetcher aliases the first repository as repo0
    return json({ data: { repo0: fixture.github.data.repository } });
  }
  if (url === 'https://api.osv.dev/v1/querybatch') {
    return json({
      results: [{ vulns: fixture.osv.vulns.map((v) => ({ id: v.id, modified: '' })) }],
    });
  }
  const vulnPrefix = 'https://api.osv.dev/v1/vulns/';
  if (url.startsWith(vulnPrefix)) {
    const record = vulnsById.get(decodeURIComponent(url.slice(vulnPrefix.length)));
    if (record) return json(record);
    return json({ code: 5, message: 'Bug not found.' }, 404);
  }
  throw new Error(`Unexpected fetch in test: ${url}`);
}

function clearCaches(): void {
  clearNpmCache();
  clearDownloadsCache();
  clearGitHubCache();
  clearOSVCache();
}

describe('fetchPackageSignals', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearCaches();
    fetchMock = vi.fn(async (input: string | URL | Request) => routeToFixture(input));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearCaches();
  });

  it('populates e18e for request@2.88.2 with the real lookup', async () => {
    const signals = await fetchPackageSignals('request', '2.88.2', { githubToken: 'test-token' });

    const expected = lookupE18e(loadE18eIndex(), 'request');
    expect(expected).not.toBeNull();
    expect(signals.e18e).toEqual(expected);
    expect(signals.e18e?.kind).toBe('preferred');
  });

  it('returns the other signals from the recorded responses', async () => {
    const signals = await fetchPackageSignals('request', '2.88.2', { githubToken: 'test-token' });

    expect(signals.name).toBe('request');
    expect(signals.resolvedVersion).toBe('2.88.2');
    expect(signals.deprecatedMessage).toBe(
      'request has been deprecated, see https://github.com/request/request/issues/3142'
    );
    expect(signals.weeklyDownloads).toBe(13611429);
    expect(signals.repoUrl).toContain('github.com/request/request');
    expect(signals.repoStatus).toBe('ok');
    expect(signals.lastCommitAt).toEqual(new Date('2024-08-14T00:09:41Z'));
    expect(signals.vulns.map((v) => v.id)).toEqual(fixture.osv.vulns.map((v) => v.id));
    expect(signals.vulns[0]?.severity).toBe('MODERATE');

    const urls = fetchMock.mock.calls.map(([input]) => urlOf(input as string | URL | Request));
    expect(urls).toContain('https://api.osv.dev/v1/querybatch');
    expect(urls).toContain('https://api.osv.dev/v1/vulns/GHSA-p8p7-x288-28g6');
  });
});

describe('clearAllCaches', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearCaches();
  });

  it('runs under ESM without throwing', () => {
    expect(() => clearAllCaches()).not.toThrow();
  });

  it('empties the source caches so the next fetch hits the network again', async () => {
    clearCaches();
    const fetchMock = vi.fn(async (input: string | URL | Request) => routeToFixture(input));
    vi.stubGlobal('fetch', fetchMock);

    await fetchPackageSignals('request', '2.88.2', { githubToken: 'test-token' });
    const firstRun = fetchMock.mock.calls.length;
    clearAllCaches();
    await fetchPackageSignals('request', '2.88.2', { githubToken: 'test-token' });

    expect(fetchMock.mock.calls.length).toBe(firstRun * 2);
  });
});
