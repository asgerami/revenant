// npm downloads parser

export interface DownloadsSignals {
  weeklyDownloads: number | null;
}

export function parseDownloads(downloads: number | null): DownloadsSignals {
  return {
    weeklyDownloads: downloads,
  };
}

interface PointDownloads {
  downloads: number;
  package: string;
}

function isPointDownloads(value: unknown): value is PointDownloads {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.downloads === 'number' && typeof record.package === 'string';
}

/**
 * Parse a `/downloads/point/last-week/<names>` response into per-name counts.
 *
 * The API returns two shapes depending on the request, not on the caller's list:
 * - one name: `{ downloads, start, end, package }`
 * - several comma-separated names: `{ [name]: { downloads, ... } | null }`
 *
 * In the bulk shape npm returns `null` for a package it has no data for. That
 * maps to 0, matching the single-package endpoint, which answers 404 for the
 * same case and the fetcher treats as 0.
 *
 * Throws when the body matches neither shape, or when a single-shape body names
 * a different package, so the fetcher can fall back to individual requests.
 */
export function parseDownloadsResponse(
  body: unknown,
  requestedNames: string[]
): Map<string, number> {
  const results = new Map<string, number>();

  if (isPointDownloads(body)) {
    if (requestedNames.length !== 1 || body.package !== requestedNames[0]) {
      throw new Error(
        `npm downloads response is for "${body.package}", expected ${requestedNames.join(',')}`
      );
    }
    results.set(body.package, body.downloads);
    return results;
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('npm downloads response has an unrecognized shape');
  }

  const map = body as Record<string, unknown>;
  for (const name of requestedNames) {
    const entry = map[name];
    results.set(name, isPointDownloads(entry) ? entry.downloads : 0);
  }
  return results;
}
