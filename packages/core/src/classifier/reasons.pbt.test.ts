import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify, STALE_DAYS } from './index';
import { DAY_MS, signalsAndNowArb } from './arbitraries';
import type { LifecycleVerdict, PackageSignals } from '../types';

// Feature: lifecycle-classifier, Property 8 — Validates: Requirements 3.1, 3.9

/**
 * Property 8 checks, shared by every generator below:
 * - reasons has at least one entry (Requirement 3.1)
 * - every reason is non-empty after trimming (Requirement 3.1)
 * - epitaph is non-empty after trimming and fits on one line (Requirement 3.9)
 */
function expectVerdictHasReasons(verdict: LifecycleVerdict): void {
  expect(Array.isArray(verdict.reasons)).toBe(true);
  expect(verdict.reasons.length).toBeGreaterThanOrEqual(1);
  for (const reason of verdict.reasons) {
    expect(typeof reason).toBe('string');
    expect(reason.trim().length).toBeGreaterThan(0);
  }
  expect(typeof verdict.epitaph).toBe('string');
  expect(verdict.epitaph.trim().length).toBeGreaterThan(0);
  expect(verdict.epitaph).not.toMatch(/[\r\n]/);
}

/**
 * Deprecation messages the uniform generator rarely or never produces:
 * empty, whitespace-only (including line breaks), and multi-line text.
 */
const blankOrMultilineMessageArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(''),
  fc.constantFrom(' ', '   ', '\t', '\n', '\r\n', ' \n\t '),
  fc
    .array(fc.constantFrom(' ', '\t', '\n', '\r', '\u00a0'), { minLength: 1, maxLength: 12 })
    .map((chars) => chars.join('')),
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 30 }),
      fc.constantFrom('\n', '\r\n'),
      fc.string({ minLength: 1, maxLength: 30 })
    )
    .map(([a, nl, b]) => `${a}${nl}${b}`)
);

/**
 * Publish age at or under one year (or null), so the epitaph uses the
 * deprecation message text instead of "Deprecated N years ago".
 */
const recentPublishAgeMsArb: fc.Arbitrary<number | null> = fc.oneof(
  fc.constant(null),
  fc.integer({ min: -30 * DAY_MS, max: 365 * DAY_MS }),
  fc.constant(365 * DAY_MS)
);

/** Deprecated package whose epitaph is built from a blank or multi-line message. */
const blankDeprecationArb = fc
  .tuple(signalsAndNowArb, blankOrMultilineMessageArb, recentPublishAgeMsArb)
  .map(([{ signals, now }, deprecatedMessage, publishAgeMs]) => ({
    signals: {
      ...signals,
      deprecatedMessage,
      lastPublishAt: publishAgeMs === null ? null : new Date(now.getTime() - publishAgeMs),
    } satisfies PackageSignals,
    now,
  }));

/**
 * ALIVE package with no signals at all: not deprecated, healthy repo,
 * no vulnerabilities, commit and publish both inside STALE_DAYS.
 */
const quietAliveArb = fc
  .tuple(
    signalsAndNowArb,
    fc.constantFrom<PackageSignals['repoStatus']>('ok', 'unknown'),
    fc.integer({ min: -30 * DAY_MS, max: STALE_DAYS * DAY_MS }),
    fc.integer({ min: -30 * DAY_MS, max: STALE_DAYS * DAY_MS })
  )
  .map(([{ signals, now }, repoStatus, commitAgeMs, publishAgeMs]) => ({
    signals: {
      ...signals,
      deprecatedMessage: null,
      repoStatus,
      vulns: [],
      lastCommitAt: new Date(now.getTime() - commitAgeMs),
      lastPublishAt: new Date(now.getTime() - publishAgeMs),
    } satisfies PackageSignals,
    now,
  }));

describe('Property 8: Every verdict has reasons', () => {
  /**
   * **Validates: Requirements 3.1, 3.9**
   *
   * Uniform generation across all lifecycle states.
   */
  it('any signals produce non-empty reasons and a one-line, non-empty epitaph', () => {
    fc.assert(
      fc.property(signalsAndNowArb, ({ signals, now }) => {
        expectVerdictHasReasons(classify(signals, now));
      }),
      { numRuns: 1000 }
    );
  });

  /**
   * **Validates: Requirements 3.1, 3.9**
   *
   * Deprecated with a blank or multi-line message and a recent (or null) publish date,
   * the path where the epitaph is taken from the message text.
   */
  it('blank or multi-line deprecation messages still yield a one-line, non-empty epitaph', () => {
    fc.assert(
      fc.property(blankDeprecationArb, ({ signals, now }) => {
        expectVerdictHasReasons(classify(signals, now));
      }),
      { numRuns: 300 }
    );
  });

  /**
   * **Validates: Requirements 3.1, 3.9**
   *
   * ALIVE with no warning signals: the fallback reason must still be present.
   */
  it('ALIVE packages with no signals still get a reason and an epitaph', () => {
    fc.assert(
      fc.property(quietAliveArb, ({ signals, now }) => {
        const verdict = classify(signals, now);
        expect(verdict.state).toBe('ALIVE');
        expectVerdictHasReasons(verdict);
      }),
      { numRuns: 200 }
    );
  });
});
