// Feature: lifecycle-classifier, Property 2 — Validates: Requirements 1.1, 1.2
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { PackageSignals } from '../types.js';
import { classify } from './index.js';
import { signalsAndNowArb } from './arbitraries.js';

type Force = 'deprecated' | 'archived' | 'both';

/**
 * Signals that always satisfy the precondition: a non-null deprecatedMessage,
 * repoStatus 'archived', or both. Everything else stays fully random.
 */
const deadSignalsAndNowArb: fc.Arbitrary<{ signals: PackageSignals; now: Date }> = fc
  .tuple(
    signalsAndNowArb,
    fc.constantFrom<Force>('deprecated', 'archived', 'both'),
    fc.string({ minLength: 0, maxLength: 120 })
  )
  .map(([{ signals, now }, force, message]) => {
    const forced: PackageSignals = { ...signals };
    if (force === 'deprecated' || force === 'both') {
      forced.deprecatedMessage = signals.deprecatedMessage ?? message;
    }
    if (force === 'archived' || force === 'both') {
      forced.repoStatus = 'archived';
    }
    return { signals: forced, now };
  });

describe('Property 2: deprecated or archived is never ALIVE or DORMANT', () => {
  /**
   * **Validates: Requirements 1.1, 1.2**
   */
  it('never classifies deprecated or archived packages as ALIVE or DORMANT', () => {
    fc.assert(
      fc.property(deadSignalsAndNowArb, ({ signals, now }) => {
        expect(
          signals.deprecatedMessage !== null || signals.repoStatus === 'archived'
        ).toBe(true);
        const { state } = classify(signals, now);
        expect(state).not.toBe('ALIVE');
        expect(state).not.toBe('DORMANT');
      }),
      { numRuns: 200 }
    );
  });
});
