import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify } from './index';
import { signalsAndNowArb } from './arbitraries';

// Feature: lifecycle-classifier, epitaph honesty — Validates: Requirements 3.9

const HEALTHY_EPITAPHS = ['Stable and maintained', 'Old but stable'];

describe('Epitaph honesty', () => {
  /**
   * **Validates: Requirements 3.9**
   *
   * A DEAD, ZOMBIE, or DYING verdict never carries a healthy-sounding epitaph.
   */
  it('DEAD, ZOMBIE, and DYING verdicts never get a healthy epitaph', () => {
    fc.assert(
      fc.property(signalsAndNowArb, ({ signals, now }) => {
        const verdict = classify(signals, now);
        fc.pre(
          verdict.state === 'DEAD' || verdict.state === 'ZOMBIE' || verdict.state === 'DYING'
        );
        expect(HEALTHY_EPITAPHS).not.toContain(verdict.epitaph);
      }),
      { numRuns: 300 }
    );
  });
});
