import type { ScanSummary } from '@revenant/core';

export const SUMMARY_TTL_MS = 6 * 60 * 60 * 1000;

export interface CachedSummary {
  total: number;
  deadCount: number;
  dyingCount: number;
  complete: boolean;
}

export function toCachedSummary(summary: ScanSummary): CachedSummary {
  return {
    total: summary.totalDependencies,
    deadCount: summary.stateCounts.DEAD + summary.stateCounts.ZOMBIE,
    dyingCount: summary.stateCounts.DYING,
    complete: summary.complete,
  };
}

export class SummaryCache {
  private readonly entries = new Map<string, { value: CachedSummary; expiresAt: number }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = SUMMARY_TTL_MS
  ) {}

  private key(owner: string, repo: string): string {
    return `${owner}/${repo}`.toLowerCase();
  }

  get(owner: string, repo: string): CachedSummary | undefined {
    const k = this.key(owner, repo);
    const entry = this.entries.get(k);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(k);
      return undefined;
    }
    return entry.value;
  }

  set(owner: string, repo: string, value: CachedSummary): void {
    this.entries.set(this.key(owner, repo), { value, expiresAt: this.now() + this.ttlMs });
  }
}

const globalForCache = globalThis as unknown as { __revenantSummaryCache?: SummaryCache };
/** Process-wide instance, kept across dev-mode module reloads. */
export const summaryCache: SummaryCache = (globalForCache.__revenantSummaryCache ??= new SummaryCache());
