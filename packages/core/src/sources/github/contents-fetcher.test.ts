import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CACHE_NAMESPACES, LayeredCache, type JsonValue } from '../../cache.js';
import { fetchPublicRepositoryFiles } from './contents-fetcher.js';

const dir = join(__dirname, '../../../../../fixtures/github/contents');
const raw = (name: string): string => readFileSync(join(dir, name), 'utf8');
const NOW = new Date('2025-01-01T00:00:00Z');
const FAST = { maxAttempts: 2, initialDelayMs: 0, maxDelayMs: 0, timeoutMs: 1000 };

type Call = { url: string; headers: Record<string, string> };
type Responder = (url: string, call: Call) => Response | Promise<Response>;

function stub(responder: Responder) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const call = { url, headers: init?.headers as Record<string, string> };
    calls.push(call);
    return responder(url, call);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const json = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });

const BASE = 'https://api.github.com/repos/octo/demo';
const newCache = () =>
  new LayeredCache<string>({
    namespace: CACHE_NAMESPACES.githubContents,
    codec: { encode: (v): JsonValue => v, decode: (v) => String(v) },
  });

function happy(url: string, call: Call): Response {
  if (url === BASE) return json(raw('repo-public.json'));
  if (url === `${BASE}/contents`) return json(raw('root-listing.json'));
  if (url === `${BASE}/contents/package.json`) return json(raw('package-json-file.json'));
  if (url === `${BASE}/contents/yarn.lock`) return json(raw('small-lockfile-file.json'));
  if (url === `${BASE}/contents/package-lock.json`) {
    expect(call.headers['Accept']).toBe('application/vnd.github.raw+json');
    return new Response(new Uint8Array(1200000).fill(32));
  }
  return json('{}', 404);
}

const opts = (fetchImpl: typeof fetch, extra = {}) => ({ fetchImpl, cache: newCache(), now: () => NOW, retry: FAST, ...extra });
const failCode = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? (e as Error).name;
  }
  return 'none';
};

describe('fetchPublicRepositoryFiles', () => {
  it('loads recognized files with correct headers, one listing, no download_url', async () => {
    const { calls, fetchImpl } = stub(happy);
    const repo = await fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(fetchImpl, { token: 'tok123' }));
    expect(repo.identity).toEqual({ type: 'github', owner: 'octo', repo: 'demo' });
    expect([...repo.files.keys()]).toEqual(['package.json', 'package-lock.json', 'yarn.lock']);
    expect(repo.files.get('package.json')).toContain('lodash');
    expect(repo.files.get('package-lock.json')?.length).toBe(1200000);
    expect(calls.map((c) => c.url)).toEqual([
      BASE,
      `${BASE}/contents`,
      `${BASE}/contents/package.json`,
      `${BASE}/contents/package-lock.json`,
      `${BASE}/contents/yarn.lock`,
    ]);
    expect(calls[0]?.url).toBe(BASE);
    for (const c of calls) {
      expect(c.headers['X-GitHub-Api-Version']).toBe('2022-11-28');
      expect(c.headers['Authorization']).toBe('Bearer tok123');
      expect(c.url).not.toContain('raw.githubusercontent');
    }
  });

  it('omits Authorization without a token and encodes URL segments', async () => {
    const { calls, fetchImpl } = stub(() => json(raw('repo-private.json')));
    await failCode(fetchPublicRepositoryFiles({ owner: 'o', repo: 'a b' }, opts(fetchImpl)));
    expect(calls[0]?.url).toBe('https://api.github.com/repos/o/a%20b');
    expect(calls[0]?.headers['Authorization']).toBeUndefined();
  });

  it('rejects private repositories before any contents or cache access', async () => {
    const { calls, fetchImpl } = stub(() => json(raw('repo-private.json')));
    const cache = newCache();
    let touched = false;
    const spy = { get: async () => ((touched = true), { hit: false, value: null, warnings: [] }), set: async () => ((touched = true), []) };
    expect(
      await failCode(
        fetchPublicRepositoryFiles({ owner: 'octo', repo: 'secret' }, { ...opts(fetchImpl), cache: spy as unknown as typeof cache })
      )
    ).toBe('private-repository-not-supported');
    expect(calls).toHaveLength(1);
    expect(touched).toBe(false);
  });

  it('serves file bodies from cache after a fresh public check', async () => {
    const cache = newCache();
    const first = stub(happy);
    await fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, { ...opts(first.fetchImpl), cache });
    const second = stub((url, call) => (url.includes('/contents/') ? json('{}', 500) : happy(url, call)));
    const repo = await fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, { ...opts(second.fetchImpl), cache });
    expect(repo.files.size).toBe(3);
    expect(second.calls.map((c) => c.url)).toEqual([BASE, `${BASE}/contents`]);
  });

  it('maps 404, forbidden and both rate-limit forms', async () => {
    const run = (res: () => Response) => failCode(fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(stub(res).fetchImpl)));
    expect(await run(() => json(raw('repo-404.json'), 404))).toBe('repository-not-found');
    expect(await run(() => json(raw('forbidden-403.json'), 403))).toBe('github-forbidden');
    expect(await run(() => json(raw('rate-limit-403.json'), 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1735689600' }))).toBe('github-rate-limited');
    expect(await run(() => json('{}', 429))).toBe('github-rate-limited');
  });

  it('does not retry non-retryable failures but retries 5xx', async () => {
    const a = stub(() => json('{}', 403));
    await failCode(fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(a.fetchImpl)));
    expect(a.calls).toHaveLength(1);

    let n = 0;
    const b = stub((url, call) => (url === BASE && n++ === 0 ? json('{}', 503) : happy(url, call)));
    const repo = await fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(b.fetchImpl));
    expect(repo.files.size).toBe(3);
    expect(b.calls.filter((c) => c.url === BASE)).toHaveLength(2);

    const c = stub(() => json('{}', 503));
    expect(await failCode(fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(c.fetchImpl)))).toBe('github-unavailable');
    expect(c.calls).toHaveLength(2);
  });

  it('treats a listed file returning 404 as malformed, and rejects unsafe listings', async () => {
    const a = stub((url, call) => (url.endsWith('/package.json') ? json('{}', 404) : happy(url, call)));
    expect(await failCode(fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(a.fetchImpl)))).toBe('github-malformed-response');
    const b = stub((url) => (url === BASE ? json(raw('repo-public.json')) : json(raw('symlink-listing.json'))));
    expect(await failCode(fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(b.fetchImpl)))).toBe('github-unsafe-entry');
    expect(b.calls).toHaveLength(2);
  });

  it('times out hung requests via the per-attempt signal', async () => {
    const { fetchImpl } = stub(
      (_u, _c) => new Promise<Response>(() => undefined)
    );
    const code = await failCode(
      fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(fetchImpl, { retry: { ...FAST, timeoutMs: 20, maxAttempts: 1 } }))
    );
    expect(code).toBe('github-unavailable');
  });

  it('propagates caller abort and passes an abortable signal to fetch', async () => {
    const controller = new AbortController();
    let received: AbortSignal | undefined;
    const fetchImpl = ((_u: unknown, init?: RequestInit) => {
      received = init?.signal ?? undefined;
      controller.abort();
      return new Promise<Response>(() => undefined);
    }) as typeof fetch;
    const p = fetchPublicRepositoryFiles({ owner: 'octo', repo: 'demo' }, opts(fetchImpl, { signal: controller.signal }));
    await expect(p).rejects.not.toHaveProperty('code', 'github-unavailable');
    expect(received?.aborted).toBe(true);
  });
});
