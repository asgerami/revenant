import { describe, expect, it } from 'vitest';
import type { ScanSummary } from '@revenant/core';
import { SummaryCache, toCachedSummary, SUMMARY_TTL_MS } from './summary-cache';

const v = { total: 5, deadCount: 2, dyingCount: 1, complete: true };

describe('SummaryCache', () => {
  it('returns stored value case-insensitively', () => {
    const c = new SummaryCache(() => 0);
    c.set('Foo', 'Bar', v);
    expect(c.get('foo', 'bar')).toEqual(v);
    expect(c.get('foo', 'other')).toBeUndefined();
  });
  it('expires after 6h', () => {
    let t = 1000;
    const c = new SummaryCache(() => t);
    c.set('a', 'b', v);
    t += SUMMARY_TTL_MS - 1;
    expect(c.get('a', 'b')).toEqual(v);
    t += 1;
    expect(c.get('a', 'b')).toBeUndefined();
  });
  it('maps DEAD+ZOMBIE to deadCount', () => {
    const s = {
      totalDependencies: 9,
      complete: false,
      stateCounts: { ALIVE: 3, DORMANT: 1, DYING: 2, DEAD: 2, ZOMBIE: 1 },
    } as unknown as ScanSummary;
    expect(toCachedSummary(s)).toEqual({ total: 9, deadCount: 3, dyingCount: 2, complete: false });
  });
});
