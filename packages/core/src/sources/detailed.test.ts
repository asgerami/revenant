import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchNpmMetadataDetailed, fetchNpmLatestDetailed, clearNpmCache } from './npm/fetcher.js';
import { fetchNpmDownloadsBulkDetailed, clearDownloadsCache } from './npm-downloads/fetcher.js';
import {
  fetchGitHubReposDetailed,
  clearGitHubCache,
  type GitHubRepoData,
} from './github/fetcher.js';
import { parseGitHubOutcome } from './github/parser.js';
import { fetchOSVVulnerabilitiesBatchDetailed, clearOSVCache } from './osv/fetcher.js';

const fast = { maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 1 };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  clearNpmCache();
  clearDownloadsCache();
  clearGitHubCache();
  clearOSVCache();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('npm detailed', () => {
  const meta = { name: 'a', 'dist-tags': { latest: '1.0.0' }, versions: {}, time: { modified: 'x' } };
  it('ok and cached', async () => {
    fetchMock.mockResolvedValue(json(meta));
    const a = await fetchNpmMetadataDetailed('a', undefined, fast);
    const b = await fetchNpmMetadataDetailed('a', undefined, fast);
    expect(a.status).toBe('ok');
    expect(b.status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('404 is not-found without retry', async () => {
    fetchMock.mockResolvedValue(json({}, 404));
    expect((await fetchNpmMetadataDetailed('a', undefined, fast)).status).toBe('not-found');
    expect((await fetchNpmLatestDetailed('a', undefined, fast)).status).toBe('not-found');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('malformed payload is non-retryable error', async () => {
    fetchMock.mockResolvedValue(json({ nope: 1 }));
    const r = await fetchNpmMetadataDetailed('a', undefined, fast);
    expect(r).toMatchObject({ status: 'error', retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('500 retries then retryable error', async () => {
    fetchMock.mockResolvedValue(json({}, 500));
    const r = await fetchNpmLatestDetailed('a', undefined, fast);
    expect(r).toMatchObject({ status: 'error', retryable: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('cancellation yields error without request', async () => {
    const c = new AbortController();
    c.abort();
    const r = await fetchNpmMetadataDetailed('a', c.signal, fast);
    expect(r).toMatchObject({ status: 'error', retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('downloads detailed', () => {
  it('one bulk request for unscoped, scoped individually, zero stays ok', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('%40s%2Fp')) return json({ downloads: 7, package: '@s/p' });
      return json({
        a: { downloads: 0, start: '', end: '', package: 'a' },
        b: { downloads: 5, start: '', end: '', package: 'b' },
      });
    });
    const r = await fetchNpmDownloadsBulkDetailed(['a', 'b', '@s/p'], undefined, fast);
    expect(r.get('a')).toEqual({ status: 'ok', value: 0 });
    expect(r.get('b')).toEqual({ status: 'ok', value: 5 });
    expect(r.get('@s/p')).toEqual({ status: 'ok', value: 7 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await fetchNpmDownloadsBulkDetailed(['a', 'b'], undefined, fast);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('caps chunks at 128', async () => {
    fetchMock.mockImplementation(async () => json({}));
    const names = Array.from({ length: 129 }, (_, i) => `p${i}`);
    await fetchNpmDownloadsBulkDetailed(names, undefined, fast);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('failure -> error per name, malformed too', async () => {
    fetchMock.mockResolvedValue(json({}, 503));
    const r = await fetchNpmDownloadsBulkDetailed(['a', 'b'], undefined, fast);
    expect(r.get('a')?.status).toBe('error');
    expect(r.get('b')?.status).toBe('error');
    fetchMock.mockResolvedValue(json([1]));
    expect((await fetchNpmDownloadsBulkDetailed(['c', 'd'], undefined, fast)).get('c')?.status).toBe('error');
  });
  it('cancellation', async () => {
    const c = new AbortController();
    c.abort();
    const r = await fetchNpmDownloadsBulkDetailed(['a'], c.signal, fast);
    expect(r.get('a')).toMatchObject({ status: 'error', retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('github detailed', () => {
  const node = { isArchived: false, isDisabled: false, pushedAt: '2024-01-01T00:00:00Z', latestRelease: null };
  it('tokenless: no request, unknown not missing', async () => {
    const r = await fetchGitHubReposDetailed(['https://github.com/a/b'], undefined, undefined, fast);
    expect(fetchMock).not.toHaveBeenCalled();
    const p = parseGitHubOutcome(r.get('https://github.com/a/b')!);
    expect(p).toMatchObject({ repoStatus: 'unknown', warning: 'github-token-missing', complete: false });
  });
  it('unsupported host', async () => {
    const r = await fetchGitHubReposDetailed(['https://gitlab.com/a/b'], 't', undefined, fast);
    expect(r.get('https://gitlab.com/a/b')?.status).toBe('unsupported');
    expect(parseGitHubOutcome(r.get('https://gitlab.com/a/b')!)).toMatchObject({
      repoStatus: 'unknown',
      warning: 'github-unsupported-host',
      complete: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('mixed batch: ok, authoritative not-found, partial error', async () => {
    fetchMock.mockResolvedValue(
      json({
        data: { repo0: node, repo1: null, repo2: null },
        errors: [
          { type: 'NOT_FOUND', path: ['repo1'], message: 'nf' },
          { type: 'INTERNAL', path: ['repo2'], message: 'boom' },
        ],
      })
    );
    const urls = ['https://github.com/a/ok', 'https://github.com/a/gone', 'https://github.com/a/flaky'];
    const r = await fetchGitHubReposDetailed(urls, 't', undefined, fast);
    expect(parseGitHubOutcome(r.get(urls[0]!)!)).toMatchObject({ repoStatus: 'ok', complete: true });
    expect(parseGitHubOutcome(r.get(urls[1]!)!)).toMatchObject({ repoStatus: 'missing', complete: true });
    expect(parseGitHubOutcome(r.get(urls[2]!)!)).toMatchObject({
      repoStatus: 'unknown',
      warning: 'github-unavailable',
      complete: false,
    });
  });
  it('null node without NOT_FOUND is never missing', async () => {
    fetchMock.mockResolvedValue(json({ data: { repo0: null } }));
    const r = await fetchGitHubReposDetailed(['https://github.com/a/b'], 't', undefined, fast);
    expect(parseGitHubOutcome(r.get('https://github.com/a/b')!).repoStatus).toBe('unknown');
  });
  it('HTTP failure and rate limit -> unknown for whole batch', async () => {
    fetchMock.mockResolvedValue(json({}, 403));
    const r = await fetchGitHubReposDetailed(['https://github.com/a/b'], 't', undefined, fast);
    expect(parseGitHubOutcome(r.get('https://github.com/a/b')!)).toMatchObject({
      repoStatus: 'unknown',
      complete: false,
    });
  });
  it('50 repos in one request, 51 in two; uses variables; cached', async () => {
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
      const n = Object.keys(body.variables).length / 2;
      expect(body.query).not.toContain('owner: "');
      return json({ data: Object.fromEntries(Array.from({ length: n }, (_, i) => [`repo${i}`, node])) });
    });
    const mk = (n: number) => Array.from({ length: n }, (_, i) => `https://github.com/o/r${i}`);
    await fetchGitHubReposDetailed(mk(50), 't', undefined, fast);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clearGitHubCache();
    fetchMock.mockClear();
    await fetchGitHubReposDetailed(mk(51), 't', undefined, fast);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await fetchGitHubReposDetailed(mk(51), 't', undefined, fast);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('cancellation -> unknown, not missing', async () => {
    const c = new AbortController();
    c.abort();
    const r = await fetchGitHubReposDetailed(['https://github.com/a/b'], 't', c.signal, fast);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(parseGitHubOutcome(r.get('https://github.com/a/b')!).repoStatus).toBe('unknown');
  });
  it('parseGitHubOutcome maps ok data', () => {
    const data: GitHubRepoData = { owner: 'a', name: 'b', isArchived: true, isDisabled: false, pushedAt: null, latestRelease: null };
    expect(parseGitHubOutcome({ status: 'ok', value: data })).toMatchObject({ repoStatus: 'archived', complete: true });
  });
});

describe('osv detailed', () => {
  const recs = [
    { name: 'a', version: '1.0.0' },
    { name: 'b', version: '2.0.0' },
  ];
  const vuln = (id: string) => ({ id, summary: 's' });
  it('grouped querybatch, empty success authoritative, hydration, cache', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/querybatch')) return json({ results: [{ vulns: [{ id: 'V1' }] }, {}] });
      return json(vuln('V1'));
    });
    const r = await fetchOSVVulnerabilitiesBatchDetailed(recs, undefined, fast);
    expect(r.get('a@1.0.0')).toEqual({ status: 'ok', value: [vuln('V1')] });
    expect(r.get('b@2.0.0')).toEqual({ status: 'ok', value: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await fetchOSVVulnerabilitiesBatchDetailed(recs, undefined, fast);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('missing slot and malformed slot are errors', async () => {
    fetchMock.mockResolvedValue(json({ results: [{ vulns: 'x' }] }));
    const r = await fetchOSVVulnerabilitiesBatchDetailed(recs, undefined, fast);
    expect(r.get('a@1.0.0')?.status).toBe('error');
    expect(r.get('b@2.0.0')?.status).toBe('error');
  });
  it('querybatch failure -> error for all', async () => {
    fetchMock.mockResolvedValue(json({}, 500));
    const r = await fetchOSVVulnerabilitiesBatchDetailed(recs, undefined, fast);
    expect([...r.values()].every((o) => o.status === 'error')).toBe(true);
  });
  it('one hydration failure errors only that package and is not cached', async () => {
    let healthy = false;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/querybatch')) {
        const q = (JSON.parse(init?.body as string) as { queries: Array<{ package: { name: string } }> }).queries;
        return json({
          results: q.map((x) => ({ vulns: [{ id: x.package.name === 'a' ? 'V1' : 'V2' }] })),
        });
      }
      if (url.endsWith('/V2') && !healthy) return json({}, 500);
      return json(vuln(url.endsWith('/V2') ? 'V2' : 'V1'));
    });
    const r = await fetchOSVVulnerabilitiesBatchDetailed(recs, undefined, fast);
    expect(r.get('a@1.0.0')?.status).toBe('ok');
    expect(r.get('b@2.0.0')?.status).toBe('error');
    healthy = true;
    const r2 = await fetchOSVVulnerabilitiesBatchDetailed(recs, undefined, fast);
    expect(r2.get('b@2.0.0')).toEqual({ status: 'ok', value: [vuln('V2')] });
  });
  it('cancellation', async () => {
    const c = new AbortController();
    c.abort();
    const r = await fetchOSVVulnerabilitiesBatchDetailed(recs, c.signal, fast);
    expect(r.get('a@1.0.0')).toMatchObject({ status: 'error', retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
