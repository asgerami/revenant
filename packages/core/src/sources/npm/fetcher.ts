// npm registry fetcher with caching and retry

import { MemoryCache } from '../../cache.js';
import { fetchWithRetry } from '../../utils/retry.js';

export interface NpmPackageMetadata {
  name: string;
  'dist-tags': {
    latest: string;
  };
  versions: {
    [version: string]: {
      deprecated?: string;
    };
  };
  time: {
    modified: string;
    [version: string]: string;
  };
}

export interface NpmLatestMetadata {
  name: string;
  version: string;
  repository?:
    | string
    | {
        type?: string;
        url?: string;
      };
}

/**
 * The npm registry answered HTTP 404: the package does not exist.
 * Distinct from network or server failures, which surface as RetryError.
 */
export class NpmNotFoundError extends Error {
  readonly packageName: string;

  constructor(packageName: string) {
    super(`npm package not found: ${packageName}`);
    this.name = 'NpmNotFoundError';
    this.packageName = packageName;
  }
}

/** A 404 is final, so it is never retried. */
const NPM_RETRY_OPTIONS = {
  shouldRetry: (error: Error) => !(error instanceof NpmNotFoundError),
};

const metadataCache = new MemoryCache<NpmPackageMetadata>();
const latestCache = new MemoryCache<NpmLatestMetadata>();

export async function fetchNpmMetadata(
  packageName: string
): Promise<NpmPackageMetadata> {
  const cacheKey = `npm:metadata:${packageName}`;
  const cached = metadataCache.get(cacheKey);
  if (cached) return cached;

  const result = await fetchWithRetry(async (signal) => {
    const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.npm.install-v1+json',
      },
      signal,
    });

    if (response.status === 404) {
      throw new NpmNotFoundError(packageName);
    }

    if (!response.ok) {
      throw new Error(
        `npm registry returned ${response.status} for ${packageName}`
      );
    }

    return (await response.json()) as NpmPackageMetadata;
  }, NPM_RETRY_OPTIONS);

  metadataCache.set(cacheKey, result);
  return result;
}

export async function fetchNpmLatest(
  packageName: string
): Promise<NpmLatestMetadata> {
  const cacheKey = `npm:latest:${packageName}`;
  const cached = latestCache.get(cacheKey);
  if (cached) return cached;

  const result = await fetchWithRetry(async (signal) => {
    const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
    const response = await fetch(url, { signal });

    if (response.status === 404) {
      throw new NpmNotFoundError(packageName);
    }

    if (!response.ok) {
      throw new Error(
        `npm registry returned ${response.status} for ${packageName}/latest`
      );
    }

    return (await response.json()) as NpmLatestMetadata;
  }, NPM_RETRY_OPTIONS);

  latestCache.set(cacheKey, result);
  return result;
}

export function clearNpmCache(): void {
  metadataCache.clear();
  latestCache.clear();
}
