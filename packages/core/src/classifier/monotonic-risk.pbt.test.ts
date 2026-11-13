import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify } from './index';
import { signalsAndNowArb, vulnArb } from './arbitraries';
import type { PackageSignals } from '../types';

type Vuln = PackageSignals['vulns'][number];

function withVulns(signals: PackageSignals, vulns: Vuln[]): PackageSignals {
  return { ...signals, vulns };
}

// Feature: lifecycle-classifier, Property 4 — Validates: Requirements 2.5, 2.6, 2.7
describe('Property 4: Monotonic Risk', () => {
  /**
   * **Validates: Requirements 2.5, 2.6, 2.7**
   *
   * For any PackageSignals, appending one more vulnerability to `vulns`
   * (all else equal) never increases the score.
   */
  it('appending a vulnerability never increases the score', () => {
    fc.assert(
      fc.property(signalsAndNowArb, vulnArb, ({ signals, now }, extra) => {
        const before = classify(signals, now).score;
        const after = classify(withVulns(signals, [...signals.vulns, extra]), now).score;

        expect(after).toBeLessThanOrEqual(before);
      }),
      { numRuns: 500 }
    );
  });

  /**
   * **Validates: Requirements 2.5, 2.6, 2.7**
   *
   * Vulnerability order does not matter: inserting the extra vulnerability at
   * any position gives the same score as appending it at the end.
   */
  it('inserting a vulnerability at any position scores the same as appending it', () => {
    fc.assert(
      fc.property(
        signalsAndNowArb,
        vulnArb,
        fc.nat(),
        ({ signals, now }, extra, rawIndex) => {
          const index = rawIndex % (signals.vulns.length + 1);
          const inserted = [
            ...signals.vulns.slice(0, index),
            extra,
            ...signals.vulns.slice(index),
          ];
          const appended = [...signals.vulns, extra];

          const insertedScore = classify(withVulns(signals, inserted), now).score;
          const appendedScore = classify(withVulns(signals, appended), now).score;

          expect(insertedScore).toBe(appendedScore);
        }
      ),
      { numRuns: 500 }
    );
  });
});
