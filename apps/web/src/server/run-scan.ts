import { scanRepository } from '@revenant/core';
import { getPersistentCache } from './db';
import { summaryCache, toCachedSummary, type CachedSummary } from './summary-cache';

/** Runs a scan to completion (bounded) and caches its summary. Returns undefined on failure/timeout. */
export async function scanToSummary(
  owner: string,
  repo: string,
  timeoutMs: number
): Promise<CachedSummary | undefined> {
  const cached = summaryCache.get(owner, repo);
  if (cached) return cached;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const gen = scanRepository(
      { type: 'github', repo: `${owner}/${repo}` },
      { githubToken: process.env.GITHUB_TOKEN || undefined, signal: ctl.signal, persistentCache: getPersistentCache() }
    );
    for (;;) {
      const step = await gen.next();
      if (step.done) {
        const value = toCachedSummary(step.value);
        summaryCache.set(owner, repo, value);
        return value;
      }
    }
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
