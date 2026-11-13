// Feature: lifecycle-classifier, Property 3 — Validates: Requirements 2.8
/**
 * Property 3: Monotonic Staleness
 *
 * For any PackageSignals with a non-null `lastCommitAt`, moving that date earlier in
 * time (more stale), all else equal, never increases `classify(signals, now).score`.
 *
 * **Validates: Requirements 2.8**
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { PackageSignals } from '../types.js';
import { classify, STALE_DAYS } from './index.js';
import { DAY_MS, signalsAndNowArb } from './arbitraries.js';

const YEAR_DAYS = 365.25;

/** Score boundaries in days: staleness penalty starts (1y), fixed-vuln penalty (730d), max (5y). */
const BOUNDARY_DAYS = [YEAR_DAYS, STALE_DAYS, 5 * YEAR_DAYS] as const;

/**
 * Base pair with a non-null `lastCommitAt`. Optionally overrides the commit age with
 * one far in the future relative to `now` (up to ~3 years ahead), which `ageMsArb`
 * only covers up to 30 days.
 */
const baseArb: fc.Arbitrary<{ signals: PackageSignals; now: Date }> = fc
  .tuple(
    signalsAndNowArb.filter(({ signals }) => signals.lastCommitAt !== null),
    fc.option(fc.integer({ min: 1, max: 3 * 366 * DAY_MS }), { nil: null, freq: 4 })
  )
  .map(([{ signals, now }, futureMs]) =>
    futureMs === null
      ? { signals, now }
      : { signals: { ...signals, lastCommitAt: new Date(now.getTime() + futureMs) }, now }
  );

/**
 * How far to move `lastCommitAt` back. `cross` targets a boundary relative to the
 * current commit age so the shift lands on, just before, or just past it.
 */
type ShiftSpec =
  | { kind: 'zero' }
  | { kind: 'small'; ms: number }
  | { kind: 'large'; ms: number }
  | { kind: 'cross'; boundaryDays: number; deltaMs: number };

const shiftSpecArb: fc.Arbitrary<ShiftSpec> = fc.oneof(
  { arbitrary: fc.constant<ShiftSpec>({ kind: 'zero' }), weight: 1 },
  {
    arbitrary: fc.integer({ min: 1, max: 2 * DAY_MS }).map((ms): ShiftSpec => ({ kind: 'small', ms })),
    weight: 2,
  },
  {
    arbitrary: fc
      .integer({ min: 1, max: 12 * 366 * DAY_MS })
      .map((ms): ShiftSpec => ({ kind: 'large', ms })),
    weight: 2,
  },
  {
    arbitrary: fc
      .record({
        boundaryDays: fc.constantFrom(...BOUNDARY_DAYS),
        deltaMs: fc.integer({ min: -2 * DAY_MS, max: 2 * DAY_MS }),
      })
      .map((r): ShiftSpec => ({ kind: 'cross', ...r })),
    weight: 3,
  }
);

function shiftMs(spec: ShiftSpec, ageMs: number): number {
  switch (spec.kind) {
    case 'zero':
      return 0;
    case 'small':
    case 'large':
      return spec.ms;
    case 'cross': {
      // Move the commit so its new age is boundary + delta. If the commit is already
      // older than that target, shift back by the same distance instead.
      return Math.abs(spec.boundaryDays * DAY_MS + spec.deltaMs - ageMs);
    }
  }
}

describe('Property 3: Monotonic Staleness', () => {
  it('moving lastCommitAt earlier never increases the score', () => {
    fc.assert(
      fc.property(baseArb, shiftSpecArb, ({ signals, now }, spec) => {
        const commitAt = signals.lastCommitAt as Date;
        const ageMs = now.getTime() - commitAt.getTime();
        const shift = shiftMs(spec, ageMs);
        expect(shift).toBeGreaterThanOrEqual(0);

        const earlier: PackageSignals = {
          ...signals,
          lastCommitAt: new Date(commitAt.getTime() - shift),
        };

        const original = classify(signals, now).score;
        const moved = classify(earlier, now).score;
        expect(moved).toBeLessThanOrEqual(original);
      }),
      { numRuns: 500 }
    );
  });
});
