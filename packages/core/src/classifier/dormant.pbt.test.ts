import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify, STALE_DAYS } from './index';
import { DAY_MS, signalsAndNowArb, vulnArb } from './arbitraries';
import type { PackageSignals } from '../types';

// Feature: lifecycle-classifier, Property 6 — Validates: Requirements 1.8

/** An age strictly older than STALE_DAYS, weighted toward just past the boundary. */
const staleAgeMsArb: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.integer({ min: STALE_DAYS * DAY_MS + 1, max: (STALE_DAYS + 3) * DAY_MS }), weight: 2 },
  { arbitrary: fc.integer({ min: STALE_DAYS * DAY_MS + 1, max: 3653 * DAY_MS }), weight: 3 }
);

/**
 * Near-DORMANT inputs: no death signal (repoStatus 'ok' or 'unknown', not deprecated),
 * publish and commit both stale, and 0..6 vulnerabilities (often non-empty).
 * Built by overriding fields of `signalsAndNowArb` so shrinking stays effective.
 */
const nearDormantArb: fc.Arbitrary<{ signals: PackageSignals; now: Date }> = fc
  .tuple(
    signalsAndNowArb,
    fc.constantFrom<PackageSignals['repoStatus']>('ok', 'unknown'),
    staleAgeMsArb,
    staleAgeMsArb,
    fc.array(vulnArb, { minLength: 0, maxLength: 6 })
  )
  .map(([{ signals, now }, repoStatus, publishAgeMs, commitAgeMs, vulns]) => ({
    now,
    signals: {
      ...signals,
      deprecatedMessage: null,
      repoStatus,
      lastPublishAt: new Date(now.getTime() - publishAgeMs),
      lastCommitAt: new Date(now.getTime() - commitAgeMs),
      vulns,
    },
  }));

describe('Property 6: DORMANT implies zero vulnerabilities', () => {
  /**
   * **Validates: Requirements 1.8**
   *
   * For any PackageSignals classified as DORMANT, signals.vulns.length is 0.
   */
  it('holds on the general signals generator', () => {
    fc.assert(
      fc.property(signalsAndNowArb, ({ signals, now }) => {
        if (classify(signals, now).state === 'DORMANT') {
          expect(signals.vulns).toHaveLength(0);
        }
      }),
      { numRuns: 500 }
    );
  });

  it('holds on the near-DORMANT generator (stale, no death signal, any vulns)', () => {
    fc.assert(
      fc.property(nearDormantArb, ({ signals, now }) => {
        if (classify(signals, now).state === 'DORMANT') {
          expect(signals.vulns).toHaveLength(0);
        }
      }),
      { numRuns: 500 }
    );
  });

  it('near-DORMANT generator produces both DORMANT and vulnerable non-DORMANT cases', () => {
    let dormant = 0;
    let vulnerable = 0;
    for (const { signals, now } of fc.sample(nearDormantArb, { numRuns: 500, seed: 6 })) {
      if (classify(signals, now).state === 'DORMANT') dormant++;
      if (signals.vulns.length > 0) vulnerable++;
    }
    expect(dormant).toBeGreaterThan(0);
    expect(vulnerable).toBeGreaterThan(0);
  });
});
