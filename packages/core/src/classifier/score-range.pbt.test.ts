import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify } from './index';
import { DAY_MS, signalsAndNowArb, vulnArb } from './arbitraries';
import type { PackageSignals } from '../types';

// Feature: lifecycle-classifier, Property 7 — Validates: Requirements 2.9, 2.10, 2.11

type Vuln = PackageSignals['vulns'][number];

const YEAR_MS = 365.25 * DAY_MS;
/** Largest |ms| a JS Date can hold; offsets stay well inside it. */
const MAX_DATE_MS = 8.64e15;

function assertScoreInRange(signals: PackageSignals, now: Date): number {
  const { score } = classify(signals, now);
  expect(typeof score).toBe('number');
  expect(Number.isNaN(score)).toBe(false);
  expect(Number.isInteger(score)).toBe(true);
  expect(score).toBeGreaterThanOrEqual(0);
  expect(score).toBeLessThanOrEqual(100);
  return score;
}

/** Up to 20 vulnerabilities, mostly unfixed CRITICAL, the heaviest penalty (35 each). */
const heavyVulnsArb: fc.Arbitrary<Vuln[]> = fc.array(
  fc.oneof(
    {
      arbitrary: vulnArb.map(
        (v): Vuln => ({ ...v, severity: 'CRITICAL', hasFix: false, fixedVersion: null })
      ),
      weight: 4,
    },
    { arbitrary: vulnArb, weight: 1 }
  ),
  { minLength: 0, maxLength: 20 }
);

/** lastCommitAt age between 5 and 200 years: full 30-point staleness penalty. */
const veryOldAgeMsArb: fc.Arbitrary<number> = fc.double({
  min: 5 * YEAR_MS,
  max: 200 * YEAR_MS,
  noNaN: true,
  noDefaultInfinity: true,
});

/**
 * Stress case: deprecated (-60) plus archived (-50) or missing (-40), many unfixed
 * CRITICAL vulns, and a very old lastCommitAt. The raw score is always <= 0.
 */
const stressArb: fc.Arbitrary<{ signals: PackageSignals; now: Date }> = fc
  .tuple(
    signalsAndNowArb,
    fc.string({ minLength: 1, maxLength: 60 }),
    fc.constantFrom<PackageSignals['repoStatus']>('archived', 'missing'),
    heavyVulnsArb,
    veryOldAgeMsArb
  )
  .map(([{ signals, now }, deprecatedMessage, repoStatus, vulns, ageMs]) => ({
    now,
    signals: {
      ...signals,
      deprecatedMessage,
      repoStatus,
      vulns,
      lastCommitAt: new Date(now.getTime() - ageMs),
    },
  }));

/**
 * lastCommitAt in the future relative to now (negative age), from 1 ms up to
 * ~30,000 years ahead, plus an invalid Date whose getTime() is NaN. Exercises the
 * upper clamp and the NaN arithmetic paths in the staleness penalty.
 */
const futureCommitArb: fc.Arbitrary<{ signals: PackageSignals; now: Date }> = fc
  .tuple(
    signalsAndNowArb,
    fc.oneof(
      { arbitrary: fc.integer({ min: 1, max: 30 * DAY_MS }), weight: 2 },
      {
        arbitrary: fc.double({
          min: 1,
          max: MAX_DATE_MS / 8,
          noNaN: true,
          noDefaultInfinity: true,
        }),
        weight: 3,
      },
      { arbitrary: fc.constant(Number.NaN), weight: 1 }
    ),
    fc.boolean()
  )
  .map(([{ signals, now }, aheadMs, futurePublish]) => {
    const future = new Date(now.getTime() + aheadMs);
    return {
      now,
      signals: {
        ...signals,
        lastCommitAt: future,
        lastPublishAt: futurePublish ? new Date(future.getTime()) : signals.lastPublishAt,
      },
    };
  });

describe('Property 7: Score is Integer in Valid Range', () => {
  it('score is a non-NaN integer in [0, 100] for uniform signals', () => {
    fc.assert(
      fc.property(signalsAndNowArb, ({ signals, now }) => {
        assertScoreInRange(signals, now);
      }),
      { numRuns: 500 }
    );
  });

  it('score clamps to 0 when penalties pile up (deprecated + archived/missing + vulns + very old)', () => {
    fc.assert(
      fc.property(stressArb, ({ signals, now }) => {
        const score = assertScoreInRange(signals, now);
        // Deprecated (60) + archived (50) or missing (40) already removes >= 100 points.
        expect(score).toBe(0);
      }),
      { numRuns: 300 }
    );
  });

  it('score stays a non-NaN integer in [0, 100] when lastCommitAt is in the future or invalid', () => {
    fc.assert(
      fc.property(futureCommitArb, ({ signals, now }) => {
        assertScoreInRange(signals, now);
      }),
      { numRuns: 300 }
    );
  });
});
