import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  clearOSVCache,
  fetchOSVVulnerabilitiesBatch,
  fetchOSVVulnerabilityById,
  type OSVQueryBatchResponse,
  type OSVVulnerability,
} from './fetcher.js';

function loadFixture<T>(name: string): T {
  const fixturePath = join(process.cwd(), '../../fixtures', `${name}.json`);
  return JSON.parse(readFileSync(fixturePath, 'utf-8')) as T;
}

const QUERYBATCH_URL = 'https://api.osv.dev/v1/querybatch';
const VULN_URL_PREFIX = 'https://api.osv.dev/v1/vulns/';

const querybatchFixture = loadFixture<OSVQueryBatchResponse>('osv/querybatch-lodash@4.17.20');
const ghsaFixture = loadFixture<OSVVulnerability>('osv/GHSA-35jh-r3h4-6jhm');
const BATCH_IDS = querybatchFixture.results[0]!.vulns.map((v) => v.id);

/** A minimal full record for IDs without a recorded fixture. */
function minimalRecord(id: string): OSVVulnerability {
  return {
    id,
    summary: `Minimal record for ${id}`,
    affected: [
      {
        package: { name: 'lodash', ecosystem: 'npm' },
        ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }],
      },
    ],
    database_specific: { severity: 'MODERATE' },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface FakeOsvOptions {
  /** querybatch response body; defaults to the recorded lodash@4.17.20 fixture */
  batch?: OSVQueryBatchResponse;
  /** IDs whose /v1/vulns/{id} request always returns HTTP 500 */
  failingIds?: ReadonlySet<string>;
}

/** Stubs global fetch with an OSV fake that serves recorded and minimal records. */
function stubOsv(options: FakeOsvOptions = {}) {
  const batch = options.batch ?? querybatchFixture;
  const failingIds = options.failingIds ?? new Set<string>();

  const fetchMock = vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    if (url === QUERYBATCH_URL) {
      return jsonResponse(batch);
    }
    if (url.startsWith(VULN_URL_PREFIX)) {
      const id = decodeURIComponent(url.slice(VULN_URL_PREFIX.length));
      if (failingIds.has(id)) {
        return jsonResponse({ code: 13, message: 'internal error' }, 500);
      }
      return jsonResponse(id === ghsaFixture.id ? ghsaFixture : minimalRecord(id));
    }
    throw new Error(`Unexpected fetch in test: ${url}`);
  });

  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function calledUrls(fetchMock: ReturnType<typeof stubOsv>): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function vulnRequests(fetchMock: ReturnType<typeof stubOsv>): string[] {
  return calledUrls(fetchMock).filter((url) => url.startsWith(VULN_URL_PREFIX));
}

describe('OSV fetcher hydration', () => {
  beforeEach(() => {
    clearOSVCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearOSVCache();
  });

  it('replaces querybatch stubs with full records in batch order', async () => {
    const fetchMock = stubOsv();

    const result = await fetchOSVVulnerabilitiesBatch([{ name: 'lodash', version: '4.17.20' }]);
    const vulns = result.get('lodash@4.17.20')!;

    expect(vulns.map((v) => v.id)).toEqual(BATCH_IDS);
    // The recorded record is returned as-is, including affected entries for other packages
    expect(vulns.find((v) => v.id === ghsaFixture.id)).toEqual(ghsaFixture);
    for (const vuln of vulns) {
      expect(vuln.affected?.length).toBeGreaterThan(0);
    }
    expect(calledUrls(fetchMock).filter((url) => url === QUERYBATCH_URL)).toHaveLength(1);
    expect(vulnRequests(fetchMock).sort()).toEqual(
      BATCH_IDS.map((id) => `${VULN_URL_PREFIX}${id}`).sort()
    );
  });

  it('requests each distinct ID once when packages share vulnerabilities', async () => {
    const shared = querybatchFixture.results[0]!.vulns;
    const fetchMock = stubOsv({
      batch: {
        results: [{ vulns: shared }, { vulns: [shared[1]!, shared[0]!] }],
      },
    });

    const result = await fetchOSVVulnerabilitiesBatch([
      { name: 'lodash', version: '4.17.20' },
      { name: 'lodash-es', version: '4.17.20' },
    ]);

    const requests = vulnRequests(fetchMock);
    expect(requests).toHaveLength(BATCH_IDS.length);
    expect(new Set(requests).size).toBe(BATCH_IDS.length);
    expect(result.get('lodash@4.17.20')!.map((v) => v.id)).toEqual(BATCH_IDS);
    expect(result.get('lodash-es@4.17.20')!.map((v) => v.id)).toEqual([
      BATCH_IDS[1],
      BATCH_IDS[0],
    ]);
  });

  it('makes no requests on a cached second call', async () => {
    const fetchMock = stubOsv();
    const packages = [{ name: 'lodash', version: '4.17.20' }];

    const first = await fetchOSVVulnerabilitiesBatch(packages);
    fetchMock.mockClear();
    const second = await fetchOSVVulnerabilitiesBatch(packages);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(second.get('lodash@4.17.20')).toEqual(first.get('lodash@4.17.20'));
  });

  it('keeps the stub, warns with the ID, and does not cache a failed record', async () => {
    vi.useFakeTimers();
    const failingId = BATCH_IDS[2]!;
    const fetchMock = stubOsv({ failingIds: new Set([failingId]) });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const packages = [{ name: 'lodash', version: '4.17.20' }];

    const pending = fetchOSVVulnerabilitiesBatch(packages);
    await vi.runAllTimersAsync();
    const vulns = (await pending).get('lodash@4.17.20')!;

    // Order is preserved and only the failing ID keeps its ID-only stub
    expect(vulns.map((v) => v.id)).toEqual(BATCH_IDS);
    expect(vulns[2]).toEqual(querybatchFixture.results[0]!.vulns[2]);
    expect(vulns[2]!.affected).toBeUndefined();
    vulns
      .filter((v) => v.id !== failingId)
      .forEach((v) => expect(v.affected?.length).toBeGreaterThan(0));

    // fetchWithRetry tried the failing ID three times, then the warning named it
    const failingUrl = `${VULN_URL_PREFIX}${failingId}`;
    expect(vulnRequests(fetchMock).filter((url) => url === failingUrl)).toHaveLength(3);
    expect(warn.mock.calls.some((args) => String(args[0]).includes(failingId))).toBe(true);

    // Second call: the package list and the failed record were not cached,
    // the successful records were
    fetchMock.mockClear();
    const retry = fetchOSVVulnerabilitiesBatch(packages);
    await vi.runAllTimersAsync();
    await retry;
    expect(calledUrls(fetchMock).filter((url) => url === QUERYBATCH_URL)).toHaveLength(1);
    expect(new Set(vulnRequests(fetchMock))).toEqual(new Set([failingUrl]));
  });

  it('runs at most 8 record requests at the same time', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `GHSA-test-${i}`);
    let inFlight = 0;
    let maxInFlight = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request): Promise<Response> => {
        const url = String(input);
        if (url === QUERYBATCH_URL) {
          return jsonResponse({ results: [{ vulns: ids.map((id) => ({ id })) }] });
        }
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        return jsonResponse(minimalRecord(decodeURIComponent(url.slice(VULN_URL_PREFIX.length))));
      })
    );

    const result = await fetchOSVVulnerabilitiesBatch([{ name: 'lodash', version: '4.17.20' }]);

    expect(maxInFlight).toBe(8);
    expect(result.get('lodash@4.17.20')!.map((v) => v.id)).toEqual(ids);
  });
});

describe('fetchOSVVulnerabilityById', () => {
  beforeEach(() => {
    clearOSVCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearOSVCache();
  });

  it('URL-encodes the ID and caches the record', async () => {
    const id = 'GHSA/odd id?x';
    const fetchMock = vi.fn(async () => jsonResponse(minimalRecord(id)));
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchOSVVulnerabilityById(id);
    const second = await fetchOSVVulnerabilityById(id);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      `${VULN_URL_PREFIX}GHSA%2Fodd%20id%3Fx`
    );
    expect(first.id).toBe(id);
    expect(second).toEqual(first);
  });
});
