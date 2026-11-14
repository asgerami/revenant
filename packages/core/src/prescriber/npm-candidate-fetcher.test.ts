import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classify } from '../classifier/index.js';
import { clearAllCaches } from '../sources/index.js';
import { createNpmCandidateFetcher } from './npm-candidate-fetcher.js';

interface LodashFixture {
  npm: { metadata: { 'dist-tags': { latest: string } }; latest: unknown };
  downloads: { downloads: number };
  osv: { vulns: unknown[] };
}

interface RecordedResponse {
  url: string;
  status: number;
  body: unknown;
}

function loadFixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(join(process.cwd(), '../../fixtures', `${name}.json`), 'utf-8')
  ) as T;
}

const lodash = loadFixture<LodashFixture>('lodash@4.17.21');
const notFoundDayJs = loadFixture<RecordedResponse>('npm/not-found-day.js');

// The lodash fixture has no GitHub section; this inline response stands in for it.
const lodashGitHubRepo = {
  isArchived: false,
  isDisabled: false,
  pushedAt: '2024-05-01T00:00:00Z',
  latestRelease: null,
};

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

function route(input: string | URL | Request): Response {
  const url = urlOf(input);
  if (url === 'https://registry.npmjs.org/lodash') return json(lodash.npm.metadata);
  if (url === 'https://registry.npmjs.org/lodash/latest') return json(lodash.npm.latest);
  if (url === 'https://api.npmjs.org/downloads/point/last-week/lodash') {
    return json(lodash.downloads);
  }
  if (url === 'https://api.github.com/graphql') {
    return json({ data: { repo0: lodashGitHubRepo } });
  }
  if (url === 'https://api.osv.dev/v1/querybatch') {
    return json({ results: [{ vulns: lodash.osv.vulns }] });
  }
  if (url === notFoundDayJs.url) return json(notFoundDayJs.body, notFoundDayJs.status);
  if (url === 'https://registry.npmjs.org/broken-pkg') {
    return json({ error: 'Internal Server Error' }, 500);
  }
  throw new Error(`Unexpected fetch in test: ${url}`);
}

describe('createNpmCandidateFetcher', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearAllCaches();
    fetchMock = vi.fn(async (input: string | URL | Request) => route(input));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearAllCaches();
  });

  it('returns found signals for the latest version of an existing package', async () => {
    const fetcher = createNpmCandidateFetcher({ githubToken: 'test-token' });

    const results = await fetcher.lookup(['lodash']);
    const lookup = results.get('lodash');

    expect(lookup?.status).toBe('found');
    if (lookup?.status !== 'found') return;
    expect(lookup.signals.name).toBe('lodash');
    expect(lookup.signals.resolvedVersion).toBe(lodash.npm.metadata['dist-tags'].latest);
    expect(lookup.signals.weeklyDownloads).toBe(lodash.downloads.downloads);
    expect(lookup.signals.repoStatus).toBe('ok');

    // OSV was queried for the latest version
    const osvCall = fetchMock.mock.calls.find(
      ([input]) => urlOf(input as string) === 'https://api.osv.dev/v1/querybatch'
    );
    const body = JSON.parse((osvCall?.[1] as RequestInit).body as string) as {
      queries: Array<{ version: string }>;
    };
    expect(body.queries[0]?.version).toBe('4.17.21');

    // The signals classify at that version
    const verdict = classify(lookup.signals, new Date('2024-06-01T00:00:00Z'));
    expect(verdict.state).toBe('ALIVE');
  });

  it('returns not-found for a name the registry answers with 404, after one request', async () => {
    const fetcher = createNpmCandidateFetcher();

    const results = await fetcher.lookup(['day.js']);

    expect(results.get('day.js')).toEqual({ status: 'not-found' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns error for a 500 after retries, without failing the other names', async () => {
    vi.useFakeTimers();
    const fetcher = createNpmCandidateFetcher({ githubToken: 'test-token' });

    const pending = fetcher.lookup(['broken-pkg', 'day.js', 'lodash']);
    await vi.runAllTimersAsync();
    const results = await pending;

    const broken = results.get('broken-pkg');
    expect(broken?.status).toBe('error');
    if (broken?.status === 'error') expect(broken.message).toContain('500');
    expect(results.get('day.js')).toEqual({ status: 'not-found' });
    expect(results.get('lodash')?.status).toBe('found');

    const brokenCalls = fetchMock.mock.calls.filter(
      ([input]) => urlOf(input as string) === 'https://registry.npmjs.org/broken-pkg'
    );
    expect(brokenCalls).toHaveLength(3);
  });

  it('returns error when the registry lists no latest dist-tag', async () => {
    fetchMock.mockImplementation(async () =>
      json({ name: 'no-latest', 'dist-tags': {}, versions: {}, time: { modified: '' } })
    );
    const fetcher = createNpmCandidateFetcher();

    const results = await fetcher.lookup(['no-latest']);

    expect(results.get('no-latest')).toEqual({
      status: 'error',
      message: 'npm registry lists no latest version for no-latest',
    });
  });

  it('runs at most 8 lookups at the same time by default', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    fetchMock.mockImplementation(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight--;
      return json(notFoundDayJs.body, 404);
    });
    const names = Array.from({ length: 20 }, (_, i) => `pkg-${i}`);
    const fetcher = createNpmCandidateFetcher();

    const results = await fetcher.lookup(names);

    expect(maxInFlight).toBe(8);
    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect([...results.keys()]).toEqual(names);
    for (const name of names) expect(results.get(name)).toEqual({ status: 'not-found' });
  });

  it('rejects a concurrency that is not a positive integer', () => {
    expect(() => createNpmCandidateFetcher({ concurrency: 0 })).toThrow(RangeError);
  });
});
