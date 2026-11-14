/**
 * Default CandidateFetcher: looks up replacement candidates on the npm registry.
 *
 * For each name it reads the registry metadata, takes the `latest` dist-tag, and
 * fetches the candidate's PackageSignals for that version through
 * fetchPackageSignals (Requirement 5.10). At most `concurrency` lookups run at
 * the same time (default 8, Requirement 5.11).
 *
 * Outcomes per name:
 * - `NpmNotFoundError` (HTTP 404 from the registry, Requirement 5.9): `not-found`.
 * - Metadata without a `latest` dist-tag: `error`.
 * - Any other failure (timeout, 5xx after retries, bad JSON): `error`.
 *
 * fetchPackageSignals already degrades on downloads, GitHub, and OSV failures
 * (`weeklyDownloads: null`, `repoStatus: 'unknown'`, empty `vulns`), so only npm
 * registry failures reach this adapter as errors. The returned `lookup` never
 * rejects: each name catches its own error, so one failure cannot sink the batch.
 */

import { fetchPackageSignals, type FetchOptions } from '../sources/index.js';
import { fetchNpmMetadata, NpmNotFoundError } from '../sources/npm/fetcher.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { RetryError } from '../utils/retry.js';
import type { CandidateFetcher, CandidateLookup } from './resolve.js';

export const DEFAULT_CANDIDATE_CONCURRENCY = 8;

export interface NpmCandidateFetcherOptions extends FetchOptions {
  /** Maximum lookups in flight at the same time. Default 8. */
  concurrency?: number;
}

function describeError(error: unknown): string {
  if (error instanceof RetryError) {
    return `${error.message}: ${error.lastError.message}`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

async function lookupOne(name: string, fetchOptions: FetchOptions): Promise<CandidateLookup> {
  try {
    const metadata = await fetchNpmMetadata(name);
    const latest: unknown = metadata['dist-tags']?.latest;
    if (typeof latest !== 'string' || latest.length === 0) {
      return { status: 'error', message: `npm registry lists no latest version for ${name}` };
    }
    const signals = await fetchPackageSignals(name, latest, fetchOptions);
    return { status: 'found', signals };
  } catch (error) {
    if (error instanceof NpmNotFoundError) return { status: 'not-found' };
    return { status: 'error', message: describeError(error) };
  }
}

/**
 * Creates the default CandidateFetcher.
 *
 * @throws RangeError when `concurrency` is not a positive integer.
 */
export function createNpmCandidateFetcher(
  options: NpmCandidateFetcherOptions = {}
): CandidateFetcher {
  const { concurrency = DEFAULT_CANDIDATE_CONCURRENCY, ...fetchOptions } = options;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(
      `createNpmCandidateFetcher: concurrency must be a positive integer, got ${concurrency}`
    );
  }

  return {
    async lookup(names: readonly string[]): Promise<ReadonlyMap<string, CandidateLookup>> {
      const lookups = await mapWithConcurrency(names, concurrency, (name) =>
        lookupOne(name, fetchOptions)
      );
      const results = new Map<string, CandidateLookup>();
      names.forEach((name, idx) => {
        const lookup = lookups[idx];
        if (lookup !== undefined && !results.has(name)) results.set(name, lookup);
      });
      return results;
    },
  };
}
