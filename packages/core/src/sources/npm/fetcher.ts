// npm registry fetcher with caching and retry

import { MemoryCache } from '../../cache.js';
import { fetchWithRetry, type RetryOptions } from '../../utils/retry.js';
import { errorToOutcome, ok, sourceError, type SourceOutcome } from '../outcome.js';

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
const NPM_RETRY_OPTIONS: RetryOptions = {
  shouldRetry: (error: Error) =>
    !(error instanceof NpmNotFoundError) && !(error instanceof NpmMalformedError),
};

/** A 2xx body that is not the expected shape. Retrying would not help. */
class NpmMalformedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NpmMalformedError';
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const metadataCache = new MemoryCache<NpmPackageMetadata>();
const latestCache = new MemoryCache<NpmLatestMetadata>();

export async function fetchNpmMetadata(
  packageName: string,
  signal?: AbortSignal,
  retry: RetryOptions = {}
): Promise<NpmPackageMetadata> {
  const cacheKey = `npm:metadata:${packageName}`;
  const cached = metadataCache.get(cacheKey);
  if (cached) return cached;

  const result = await fetchWithRetry(async (attemptSignal) => {
    const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.npm.install-v1+json',
      },
      signal: attemptSignal,
    });

    if (response.status === 404) {
      throw new NpmNotFoundError(packageName);
    }

    if (!response.ok) {
      throw new Error(
        `npm registry returned ${response.status} for ${packageName}`
      );
    }

    const body = (await response.json()) as unknown;
    if (
      !isObject(body) ||
      !isObject(body['dist-tags']) ||
      !isObject(body['versions'])
    ) {
      throw new NpmMalformedError(`npm metadata for ${packageName} is malformed`);
    }
    return body as unknown as NpmPackageMetadata;
  }, { ...NPM_RETRY_OPTIONS, ...retry, signal });

  metadataCache.set(cacheKey, result);
  return result;
}

export async function fetchNpmLatest(
  packageName: string,
  signal?: AbortSignal,
  retry: RetryOptions = {}
): Promise<NpmLatestMetadata> {
  const cacheKey = `npm:latest:${packageName}`;
  const cached = latestCache.get(cacheKey);
  if (cached) return cached;

  const result = await fetchWithRetry(async (attemptSignal) => {
    const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
    const response = await fetch(url, { signal: attemptSignal });

    if (response.status === 404) {
      throw new NpmNotFoundError(packageName);
    }

    if (!response.ok) {
      throw new Error(
        `npm registry returned ${response.status} for ${packageName}/latest`
      );
    }

    const body = (await response.json()) as unknown;
    if (!isObject(body) || typeof body['version'] !== 'string') {
      throw new NpmMalformedError(`npm latest for ${packageName} is malformed`);
    }
    return body as unknown as NpmLatestMetadata;
  }, { ...NPM_RETRY_OPTIONS, ...retry, signal });

  latestCache.set(cacheKey, result);
  return result;
}

async function toOutcome<T>(
  signal: AbortSignal | undefined,
  run: () => Promise<T>
): Promise<SourceOutcome<T>> {
  try {
    return ok(await run());
  } catch (error) {
    if (signal?.aborted) return errorToOutcome(error, signal);
    if (error instanceof NpmNotFoundError) {
      return { status: 'not-found', message: error.message };
    }
    if (error instanceof NpmMalformedError) return sourceError(error.message, false);
    return errorToOutcome(error, signal);
  }
}

/** Detailed variant: 404 -> not-found; malformed/operational failures -> error. */
export function fetchNpmMetadataDetailed(
  packageName: string,
  signal?: AbortSignal,
  retry?: RetryOptions
): Promise<SourceOutcome<NpmPackageMetadata>> {
  return toOutcome(signal, () => fetchNpmMetadata(packageName, signal, retry));
}

export function fetchNpmLatestDetailed(
  packageName: string,
  signal?: AbortSignal,
  retry?: RetryOptions
): Promise<SourceOutcome<NpmLatestMetadata>> {
  return toOutcome(signal, () => fetchNpmLatest(packageName, signal, retry));
}

export function clearNpmCache(): void {
  metadataCache.clear();
  latestCache.clear();
}
