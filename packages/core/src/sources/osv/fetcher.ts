// OSV API fetcher with batching, caching, and retry

import { MemoryCache } from '../../cache.js';
import { fetchWithRetry, type RetryOptions } from '../../utils/retry.js';
import { errorToOutcome, ok, sourceError, type SourceOutcome } from '../outcome.js';
import { mapWithConcurrency } from '../../utils/concurrency.js';

export interface OSVQuery {
  package: {
    name: string;
    ecosystem: string;
  };
  version: string;
}

export interface OSVVulnerability {
  id: string;
  summary?: string;
  details?: string;
  severity?: Array<{
    type: string;
    score: string;
  }>;
  affected?: Array<{
    package: {
      name: string;
      ecosystem: string;
    };
    ranges?: Array<{
      type: string;
      events: Array<{
        introduced?: string;
        fixed?: string;
      }>;
    }>;
    versions?: string[];
  }>;
  database_specific?: {
    severity?: string;
  };
}

export interface OSVQueryBatchResponse {
  results: Array<{
    vulns: OSVVulnerability[];
  }>;
}

/** At most this many `GET /v1/vulns/{id}` requests run at the same time. */
const HYDRATION_CONCURRENCY = 8;

// Per-package vulnerability lists, keyed `osv:<name>@<version>`.
const osvCache = new MemoryCache<OSVVulnerability[]>();
// Full vulnerability records, keyed `osv:vuln:<id>`. Only successful fetches are cached.
const osvVulnCache = new MemoryCache<OSVVulnerability>();

/**
 * GET https://api.osv.dev/v1/vulns/{id} through fetchWithRetry, cached in memory
 * by `osv:vuln:<id>` for 24 hours. Throws when the request fails after retries
 * or the body is not a vulnerability record. Failures are not cached.
 */
export async function fetchOSVVulnerabilityById(
  id: string,
  signal?: AbortSignal,
  retry: RetryOptions = {}
): Promise<OSVVulnerability> {
  const cacheKey = `osv:vuln:${id}`;
  const cached = osvVulnCache.get(cacheKey);
  if (cached) return cached;

  const record = await fetchWithRetry(async (attemptSignal) => {
    const response = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, {
      signal: attemptSignal,
    });

    if (!response.ok) {
      throw new Error(`OSV API returned ${response.status} for ${id}`);
    }

    const data = await response.json();
    if (
      typeof data !== 'object' ||
      data === null ||
      typeof (data as { id?: unknown }).id !== 'string'
    ) {
      throw new Error(`OSV API returned a malformed record for ${id}`);
    }
    return data as OSVVulnerability;
  }, { ...retry, signal });

  osvVulnCache.set(cacheKey, record);
  return record;
}

/**
 * Replaces each ID-only querybatch stub with its full record. Distinct IDs are
 * fetched once, at most HYDRATION_CONCURRENCY at a time. A failed fetch keeps the
 * stub and logs a warning naming the ID. Returns the IDs that failed.
 */
async function hydrateVulnerabilities(
  stubsByPackage: Map<string, OSVVulnerability[]>
): Promise<{ hydrated: Map<string, OSVVulnerability[]>; failedIds: Set<string> }> {
  const ids = [
    ...new Set([...stubsByPackage.values()].flatMap((vulns) => vulns.map((v) => v.id))),
  ];

  const records = await mapWithConcurrency(ids, HYDRATION_CONCURRENCY, async (id) => {
    try {
      return await fetchOSVVulnerabilityById(id);
    } catch (error) {
      console.warn(`Failed to fetch full OSV record ${id}; keeping the batch entry:`, error);
      return null;
    }
  });

  const byId = new Map<string, OSVVulnerability>();
  const failedIds = new Set<string>();
  ids.forEach((id, idx) => {
    const record = records[idx];
    if (record) {
      byId.set(id, record);
    } else {
      failedIds.add(id);
    }
  });

  const hydrated = new Map<string, OSVVulnerability[]>();
  for (const [key, stubs] of stubsByPackage) {
    hydrated.set(
      key,
      stubs.map((stub) => byId.get(stub.id) ?? stub)
    );
  }

  return { hydrated, failedIds };
}

export async function fetchOSVVulnerabilities(
  packageName: string,
  version: string
): Promise<OSVVulnerability[]> {
  const cacheKey = `osv:${packageName}@${version}`;
  const cached = osvCache.get(cacheKey);
  if (cached) return cached;

  try {
    const result = await fetchWithRetry(async (signal) => {
      const response = await fetch('https://api.osv.dev/v1/query', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          package: {
            name: packageName,
            ecosystem: 'npm',
          },
          version,
        }),
      });

      if (!response.ok) {
        throw new Error(`OSV API returned ${response.status}`);
      }

      const data = (await response.json()) as { vulns?: OSVVulnerability[] };
      return data.vulns || [];
    });

    osvCache.set(cacheKey, result);
    return result;
  } catch (error) {
    console.warn(`Failed to fetch OSV data for ${packageName}@${version}:`, error);
    return [];
  }
}

export async function fetchOSVVulnerabilitiesBatch(
  packages: Array<{ name: string; version: string }>
): Promise<Map<string, OSVVulnerability[]>> {
  const results = new Map<string, OSVVulnerability[]>();

  // Check cache first
  const uncached: Array<{ name: string; version: string }> = [];
  for (const pkg of packages) {
    const cacheKey = `osv:${pkg.name}@${pkg.version}`;
    const cached = osvCache.get(cacheKey);
    if (cached) {
      results.set(`${pkg.name}@${pkg.version}`, cached);
    } else {
      uncached.push(pkg);
    }
  }

  if (uncached.length === 0) {
    return results;
  }

  // OSV querybatch supports up to 1000 queries per request
  const batchSize = 1000;
  const stubsByPackage = new Map<string, OSVVulnerability[]>();
  for (let i = 0; i < uncached.length; i += batchSize) {
    const batch = uncached.slice(i, i + batchSize);
    const batchResults = await fetchBatch(batch);

    if (batchResults === null) {
      // Batch failed: empty lists for its packages, not cached
      for (const pkg of batch) {
        results.set(`${pkg.name}@${pkg.version}`, []);
      }
      continue;
    }

    for (const [key, vulns] of batchResults) {
      stubsByPackage.set(key, vulns);
    }
  }

  // querybatch returns IDs only; fetch the full records across all packages
  const { hydrated, failedIds } = await hydrateVulnerabilities(stubsByPackage);

  for (const [key, vulns] of hydrated) {
    results.set(key, vulns);
    // A list still holding a stub is not cached, so the next call retries it
    if (!vulns.some((v) => failedIds.has(v.id))) {
      osvCache.set(`osv:${key}`, vulns);
    }
  }

  return results;
}

/** One querybatch request. Returns ID-only stubs per `name@version`, or null on failure. */
async function fetchBatch(
  packages: Array<{ name: string; version: string }>
): Promise<Map<string, OSVVulnerability[]> | null> {
  const results = new Map<string, OSVVulnerability[]>();

  const queries: OSVQuery[] = packages.map((pkg) => ({
    package: {
      name: pkg.name,
      ecosystem: 'npm',
    },
    version: pkg.version,
  }));

  try {
    const response = await fetchWithRetry(async (signal) => {
      const res = await fetch('https://api.osv.dev/v1/querybatch', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ queries }),
      });

      if (!res.ok) {
        throw new Error(`OSV API returned ${res.status}`);
      }

      return (await res.json()) as OSVQueryBatchResponse;
    });

    // Map results back to packages
    packages.forEach((pkg, idx) => {
      const vulns = response.results[idx]?.vulns || [];
      results.set(`${pkg.name}@${pkg.version}`, vulns);
    });
  } catch (error) {
    console.warn('OSV batch fetch failed:', error);
    return null;
  }

  return results;
}

const QUERYBATCH_SIZE = 1000;

/**
 * Detailed querybatch + hydration. One outcome per `name@version`. A successful
 * empty list is authoritative. A querybatch failure, missing/malformed result slot,
 * or failed hydration of any of a package's IDs yields `error` for that package.
 * Only fully hydrated lists are cached.
 */
export async function fetchOSVVulnerabilitiesBatchDetailed(
  packages: Array<{ name: string; version: string }>,
  signal?: AbortSignal,
  retry: RetryOptions = {}
): Promise<Map<string, SourceOutcome<OSVVulnerability[]>>> {
  const out = new Map<string, SourceOutcome<OSVVulnerability[]>>();
  const uncached: Array<{ name: string; version: string }> = [];
  for (const pkg of packages) {
    const key = `${pkg.name}@${pkg.version}`;
    if (out.has(key) || uncached.some((p) => p.name === pkg.name && p.version === pkg.version)) {
      continue;
    }
    const cached = osvCache.get(`osv:${key}`);
    if (cached) out.set(key, ok(cached));
    else uncached.push(pkg);
  }
  const stubs = new Map<string, OSVVulnerability[]>();
  for (let i = 0; i < uncached.length; i += QUERYBATCH_SIZE) {
    const chunk = uncached.slice(i, i + QUERYBATCH_SIZE);
    let body: unknown;
    try {
      body = await fetchWithRetry(async (attemptSignal) => {
        const res = await fetch('https://api.osv.dev/v1/querybatch', {
          method: 'POST',
          signal: attemptSignal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            queries: chunk.map((p) => ({
              package: { name: p.name, ecosystem: 'npm' },
              version: p.version,
            })),
          }),
        });
        if (!res.ok) throw new Error(`OSV API returned ${res.status}`);
        return await res.json();
      }, { ...retry, signal });
    } catch (error) {
      const o = errorToOutcome<OSVVulnerability[]>(error, signal);
      for (const p of chunk) out.set(`${p.name}@${p.version}`, o);
      continue;
    }
    const results = (body as { results?: unknown } | null)?.results;
    chunk.forEach((p, idx) => {
      const key = `${p.name}@${p.version}`;
      const slot = Array.isArray(results) ? (results[idx] as { vulns?: unknown } | undefined) : undefined;
      if (!slot || typeof slot !== 'object') {
        out.set(key, sourceError(`OSV querybatch has no result slot for ${key}`, true));
        return;
      }
      const vulns = slot.vulns ?? [];
      if (
        !Array.isArray(vulns) ||
        vulns.some(
          (v: unknown) => typeof v !== 'object' || v === null || typeof (v as { id?: unknown }).id !== 'string'
        )
      ) {
        out.set(key, sourceError(`OSV querybatch result for ${key} is malformed`, false));
        return;
      }
      stubs.set(key, vulns as OSVVulnerability[]);
    });
  }
  const ids = [...new Set([...stubs.values()].flatMap((v) => v.map((x) => x.id)))];
  const records = await mapWithConcurrency(ids, HYDRATION_CONCURRENCY, async (id) => {
    try {
      return { id, record: await fetchOSVVulnerabilityById(id, signal, retry) };
    } catch (error) {
      return { id, error: errorToOutcome(error, signal) };
    }
  });
  const byId = new Map<string, OSVVulnerability>();
  const failed = new Map<string, string>();
  for (const r of records) {
    if (!r) continue;
    if ('record' in r && r.record) byId.set(r.id, r.record);
    else if ('error' in r && r.error.status === 'error') failed.set(r.id, r.error.message);
  }
  for (const [key, list] of stubs) {
    const bad = list.find((v) => failed.has(v.id));
    if (bad) {
      out.set(
        key,
        sourceError(
          `OSV hydration failed for ${bad.id}: ${failed.get(bad.id)}`,
          signal?.aborted ? false : true
        )
      );
      continue;
    }
    const full = list.map((v) => byId.get(v.id) ?? v);
    osvCache.set(`osv:${key}`, full);
    out.set(key, ok(full));
  }
  return out;
}

export function clearOSVCache(): void {
  osvCache.clear();
  osvVulnCache.clear();
}
