import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify } from './index';
import { signalsAndNowArb } from './arbitraries';
import type { LifecycleState } from '../types';

// Feature: lifecycle-classifier, Property 1: Determinism — Validates: Requirements 4.3
describe('Property 1: Determinism', () => {
  /**
   * **Validates: Requirements 4.3**
   *
   * For any PackageSignals and evaluation timestamp, calling classify multiple times
   * with identical inputs produces identical verdicts (state, score, reasons, epitaph).
   */
  it('returns identical verdicts for identical inputs', () => {
    fc.assert(
      fc.property(signalsAndNowArb, signalsAndNowArb, ({ signals, now }, other) => {
        const first = classify(signals, now);
        // Interleave an unrelated call so leftover state between calls would surface.
        classify(other.signals, other.now);
        const second = classify(signals, now);
        const fromClone = classify(structuredClone(signals), new Date(now.getTime()));

        expect(second).toStrictEqual(first);
        expect(fromClone).toStrictEqual(first);
      }),
      { numRuns: 500 }
    );
  });

  it('generator reaches every lifecycle state', () => {
    const seen = new Set<LifecycleState>();
    for (const { signals, now } of fc.sample(signalsAndNowArb, { numRuns: 2000, seed: 42 })) {
      seen.add(classify(signals, now).state);
    }
    expect([...seen].sort()).toEqual(['ALIVE', 'DEAD', 'DORMANT', 'DYING', 'ZOMBIE']);
  });
});
