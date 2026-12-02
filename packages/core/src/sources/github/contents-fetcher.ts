// Public GitHub repository root loader using the REST Contents API.
import { DEFAULT_CACHE_TTL_MS, CACHE_NAMESPACES, LayeredCache, type JsonValue } from '../../cache.js';
import { ScanLoadingError } from '../../scanner/errors.js';
import type { LoadedRepository, RecognizedRepositoryFile, ScanWarning } from '../../types.js';
import { RetryError, fetchWithRetry, type RetryOptions } from '../../utils/retry.js';
import {
  needsRawMedia,
  parseJsonFileContent,
  parseRawFileContent,
  parseRepositoryVisibility,
  parseRootListing,
  type RootFileEntry,
} from './contents-parser.js';

const API_BASE = 'https://api.github.com';
const API_VERSION = '2022-11-28';

export interface FetchPublicRepositoryFilesOptions {
  token?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  cache?: LayeredCache<string>;
  now?: () => Date;
  retry?: Pick<RetryOptions, 'maxAttempts' | 'initialDelayMs' | 'maxDelayMs' | 'timeoutMs'>;
}

const defaultCache = new LayeredCache<string>({
  namespace: CACHE_NAMESPACES.githubContents,
  ttlMs: DEFAULT_CACHE_TTL_MS,
  codec: {
    encode: (value: string): JsonValue => value,
    decode: (value: JsonValue): string => {
      if (typeof value !== 'string') throw new Error('Invalid cached file');
      return value;
    },
  },
});

function classifyFailure(response: Response, what: string): ScanLoadingError {
  const status = response.status;
  if (status === 404) {
    return new ScanLoadingError('repository-not-found', `${what} was not found`);
  }
  if (status === 429 || (status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    const suffix = Number.isFinite(reset) && reset > 0 ? ` (resets at ${new Date(reset * 1000).toISOString()})` : '';
    return new ScanLoadingError('github-rate-limited', `GitHub rate limit exceeded${suffix}`);
  }
  if (status === 403) {
    return new ScanLoadingError('github-forbidden', `GitHub denied access to ${what}`);
  }
  if (status >= 500 || status === 408) {
    return new ScanLoadingError('github-unavailable', `GitHub returned ${status} for ${what}`, true);
  }
  return new ScanLoadingError('github-unavailable', `GitHub returned ${status} for ${what}`);
}

export async function fetchPublicRepositoryFiles(
  repository: { owner: string; repo: string },
  options: FetchPublicRepositoryFilesOptions = {}
): Promise<LoadedRepository> {
  const { owner, repo } = repository;
  const doFetch = options.fetchImpl ?? fetch;
  const cache = options.cache ?? defaultCache;
  const now = options.now ?? (() => new Date());
  const base = `${API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const headers = (accept: string): Record<string, string> => {
    const h: Record<string, string> = { Accept: accept, 'X-GitHub-Api-Version': API_VERSION };
    if (options.token) h['Authorization'] = `Bearer ${options.token}`;
    return h;
  };

  const request = async <T>(
    url: string,
    accept: string,
    what: string,
    read: (response: Response) => Promise<T>
  ): Promise<T> => {
    try {
      return await fetchWithRetry(
        async (signal) => {
          const response = await doFetch(url, { headers: headers(accept), signal, redirect: 'error' });
          if (!response.ok) throw classifyFailure(response, what);
          return read(response);
        },
        {
          ...options.retry,
          signal: options.signal,
          shouldRetry: (error) => !(error instanceof ScanLoadingError) || error.retryable,
        }
      );
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (error instanceof ScanLoadingError) throw error;
      if (error instanceof RetryError) {
        throw new ScanLoadingError('github-unavailable', `GitHub request for ${what} failed: ${error.lastError.message}`, true);
      }
      throw new ScanLoadingError('github-unavailable', `GitHub request for ${what} failed`, true);
    }
  };

  const readJson = async (response: Response): Promise<unknown> => {
    try {
      return await response.json();
    } catch {
      throw new ScanLoadingError('github-malformed-response', 'GitHub returned invalid JSON');
    }
  };

  // 1. Visibility check: must precede every contents request and cache access.
  const metadata = parseRepositoryVisibility(
    await request(base, 'application/vnd.github+json', 'repository', readJson)
  );
  if (metadata.isPrivate) {
    throw new ScanLoadingError(
      'private-repository-not-supported',
      'Private repositories are not supported'
    );
  }

  // 2. One root listing.
  const entries = parseRootListing(
    await request(`${base}/contents`, 'application/vnd.github+json', 'repository root', readJson)
  );

  const files = new Map<RecognizedRepositoryFile, string>();
  const warnings: ScanWarning[] = [];
  const loadFile = async (entry: RootFileEntry): Promise<string> => {
    const url = `${base}/contents/${encodeURIComponent(entry.name)}`;
    if (needsRawMedia(entry)) {
      return parseRawFileContent(
        await request(url, 'application/vnd.github.raw+json', entry.name, async (response) =>
          new Uint8Array(await response.arrayBuffer())
        ),
        entry
      );
    }
    return parseJsonFileContent(
      await request(url, 'application/vnd.github+json', entry.name, readJson),
      entry
    );
  };

  for (const entry of entries) {
    const key = `${owner}/${repo}/${entry.name}@${entry.sha}`;
    const context = { now: now(), signal: options.signal };
    const cached = await cache.get(key, context);
    for (const w of cached.warnings) warnings.push({ code: w.code, message: w.message, source: w.source });
    if (cached.hit) {
      files.set(entry.name, cached.value);
      continue;
    }
    let content: string;
    try {
      content = await loadFile(entry);
    } catch (error) {
      if (error instanceof ScanLoadingError && error.code === 'repository-not-found') {
        throw new ScanLoadingError('github-malformed-response', `${entry.name} was listed but could not be read`);
      }
      throw error;
    }
    files.set(entry.name, content);
    for (const w of await cache.set(key, content, { now: now(), signal: options.signal })) {
      warnings.push({ code: w.code, message: w.message, source: w.source });
    }
  }

  return { identity: { type: 'github', owner, repo }, files, warnings };
}
