// npm downloads API fetcher with caching and retry

import { MemoryCache } from '../../cache.js';
import { fetchWithRetry, type RetryOptions } from '../../utils/retry.js';
import { errorToOutcome, ok, type SourceOutcome } from '../outcome.js';
import { parseDownloadsResponse } from './parser.js';

export interface NpmDownloadsResponse {
  downloads: number;
  start: string;
  end: string;
  package: string;
}

export interface NpmBulkDownloadsResponse {
  [packageName: string]: {
    downloads: number;
    start: string;
    end: string;
    package: string;
  } | null;
}

const downloadsCache = new MemoryCache<number>();

export async function fetchNpmDownloads(packageName: string): Promise<number | null> {
  const cacheKey = `npm-downloads:${packageName}`;
  const cached = downloadsCache.get(cacheKey);
  if (cached !== null) return cached;

  try {
    const result = await fetchWithRetry(async (signal) => {
      const url = `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`;
      const response = await fetch(url, { signal });

      if (!response.ok) {
        // npm downloads API returns 404 for packages with no downloads
        if (response.status === 404) {
          return 0;
        }
        throw new Error(
          `npm downloads API returned ${response.status} for ${packageName}`
        );
      }

      const data = (await response.json()) as NpmDownloadsResponse;
      return data.downloads;
    });

    downloadsCache.set(cacheKey, result);
    return result;
  } catch (error) {
    // If we fail to fetch downloads, return null rather than failing the whole scan
    console.warn(`Failed to fetch downloads for ${packageName}:`, error);
    return null;
  }
}

export async function fetchNpmDownloadsBulk(
  packageNames: string[]
): Promise<Map<string, number | null>> {
  const results = new Map<string, number | null>();

  // Separate scoped and unscoped packages
  const unscopedPackages = packageNames.filter((name) => !name.startsWith('@'));
  const scopedPackages = packageNames.filter((name) => name.startsWith('@'));

  // Fetch unscoped packages in bulk (up to 128 at a time per API limit)
  const chunkSize = 128;
  for (let i = 0; i < unscopedPackages.length; i += chunkSize) {
    const chunk = unscopedPackages.slice(i, i + chunkSize);
    const bulkResults = await fetchBulkChunk(chunk);
    for (const [name, downloads] of bulkResults) {
      results.set(name, downloads);
    }
  }

  // Fetch scoped packages individually (bulk API doesn't support them)
  for (const packageName of scopedPackages) {
    const downloads = await fetchNpmDownloads(packageName);
    results.set(packageName, downloads);
  }

  return results;
}

async function fetchBulkChunk(packageNames: string[]): Promise<Map<string, number | null>> {
  const results = new Map<string, number | null>();

  // Check cache first
  const uncached: string[] = [];
  for (const name of packageNames) {
    const cacheKey = `npm-downloads:${name}`;
    const cached = downloadsCache.get(cacheKey);
    if (cached !== null) {
      results.set(name, cached);
    } else {
      uncached.push(name);
    }
  }

  if (uncached.length === 0) {
    return results;
  }

  try {
    const bulkData = await fetchWithRetry(async (signal) => {
      const packageList = uncached.join(',');
      const url = `https://api.npmjs.org/downloads/point/last-week/${packageList}`;
      const response = await fetch(url, { signal });

      if (!response.ok) {
        throw new Error(`npm downloads API returned ${response.status}`);
      }

      return (await response.json()) as unknown;
    });

    // A one-name chunk gets the single-package shape; the parser handles both
    const parsed = parseDownloadsResponse(bulkData, uncached);
    for (const [name, downloads] of parsed) {
      results.set(name, downloads);
      downloadsCache.set(`npm-downloads:${name}`, downloads);
    }
  } catch (error) {
    console.warn('Bulk downloads fetch failed, falling back to individual:', error);
    // Fallback to individual fetches
    for (const name of uncached) {
      const downloads = await fetchNpmDownloads(name);
      results.set(name, downloads);
    }
  }

  return results;
}

const BULK_CHUNK_SIZE = 128;

async function fetchSingleDetailed(
  name: string,
  signal: AbortSignal | undefined,
  retry: RetryOptions
): Promise<SourceOutcome<number>> {
  const cacheKey = `npm-downloads:${name}`;
  const cached = downloadsCache.get(cacheKey);
  if (cached !== null) return ok(cached);
  try {
    const value = await fetchWithRetry(async (attemptSignal) => {
      const url = `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(name)}`;
      const response = await fetch(url, { signal: attemptSignal });
      // The downloads API answers 404 for a package with no download data.
      if (response.status === 404) return 0;
      if (!response.ok) {
        throw new Error(`npm downloads API returned ${response.status} for ${name}`);
      }
      const data = (await response.json()) as Partial<NpmDownloadsResponse> | null;
      if (!data || typeof data.downloads !== 'number') {
        throw new Error(`npm downloads response for ${name} is malformed`);
      }
      return data.downloads;
    }, { ...retry, signal });
    downloadsCache.set(cacheKey, value);
    return ok(value);
  } catch (error) {
    return errorToOutcome(error, signal);
  }
}

async function fetchChunkDetailed(
  names: string[],
  signal: AbortSignal | undefined,
  retry: RetryOptions,
  out: Map<string, SourceOutcome<number>>
): Promise<void> {
  const uncached: string[] = [];
  for (const name of names) {
    const cached = downloadsCache.get(`npm-downloads:${name}`);
    if (cached !== null) out.set(name, ok(cached));
    else uncached.push(name);
  }
  if (uncached.length === 0) return;
  try {
    const body = await fetchWithRetry(async (attemptSignal) => {
      const url = `https://api.npmjs.org/downloads/point/last-week/${uncached.join(',')}`;
      const response = await fetch(url, { signal: attemptSignal });
      if (!response.ok) throw new Error(`npm downloads API returned ${response.status}`);
      return (await response.json()) as unknown;
    }, { ...retry, signal });
    const parsed = parseDownloadsResponse(body, uncached);
    for (const name of uncached) {
      const downloads = parsed.get(name);
      if (downloads === undefined) {
        out.set(name, errorToOutcome(new Error(`no downloads entry for ${name}`)));
        continue;
      }
      downloadsCache.set(`npm-downloads:${name}`, downloads);
      out.set(name, ok(downloads));
    }
  } catch (error) {
    for (const name of uncached) out.set(name, errorToOutcome(error, signal));
  }
}

/**
 * One outcome per requested name. Unscoped names go in one bulk request per
 * 128-name chunk; scoped names are requested individually. A failed bulk request
 * yields an error for every name in it (no fallback fan-out). Zero stays ok(0).
 */
export async function fetchNpmDownloadsBulkDetailed(
  packageNames: string[],
  signal?: AbortSignal,
  retry: RetryOptions = {}
): Promise<Map<string, SourceOutcome<number>>> {
  const out = new Map<string, SourceOutcome<number>>();
  const names = [...new Set(packageNames)];
  const unscoped = names.filter((n) => !n.startsWith('@'));
  const scoped = names.filter((n) => n.startsWith('@'));
  for (let i = 0; i < unscoped.length; i += BULK_CHUNK_SIZE) {
    await fetchChunkDetailed(unscoped.slice(i, i + BULK_CHUNK_SIZE), signal, retry, out);
  }
  for (const name of scoped) {
    out.set(name, await fetchSingleDetailed(name, signal, retry));
  }
  return out;
}

export function clearDownloadsCache(): void {
  downloadsCache.clear();
}
