import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { classify, STALE_DAYS, ZOMBIE_DOWNLOADS } from './index';
import { signalsAndNowArb } from './arbitraries';
import type { PackageSignals } from '../types';

// Feature: lifecycle-classifier, Property 5 — Validates: Requirements 1.5

/**
 * Independent oracle for the DEAD criteria (Requirements 1.1–1.4, 5.1).
 * Written from the spec, not from the classifier: plain millisecond arithmetic,
 * no use of `daysSince` / `isStale`.
 */
const MS_PER_DAY = 86_400_000;
const STALE_MS = STALE_DAYS * MS_PER_DAY;

function publishOlderThanStale(lastPublishAt: Date | null, now: Date): boolean {
  // Requirement 5.1: a null lastPublishAt is treated as infinitely old.
  if (lastPublishAt === null) return true;
  return now.getTime() - lastPublishAt.getTime() > STALE_MS;
}

function meetsDeadCriterion(s: PackageSignals, now: Date): boolean {
  return (
    s.deprecatedMessage !== null ||
    s.repoStatus === 'archived' ||
    s.repoStatus === 'disabled' ||
    (s.repoStatus === 'missing' && publishOlderThanStale(s.lastPublishAt, now))
  );
}

/** Requirement 5.3: null weeklyDownloads counts as zero. */
function downloadsOf(s: PackageSignals): number {
  return s.weeklyDownloads ?? 0;
}

/** Downloads concentrated around and above ZOMBIE_DOWNLOADS, plus null. */
const zombieDownloadsArb: fc.Arbitrary<number | null> = fc.oneof(
  { arbitrary: fc.integer({ min: ZOMBIE_DOWNLOADS - 1_000, max: ZOMBIE_DOWNLOADS + 1_000 }), weight: 3 },
  { arbitrary: fc.constantFrom(ZOMBIE_DOWNLOADS - 1, ZOMBIE_DOWNLOADS, ZOMBIE_DOWNLOADS + 1), weight: 2 },
  { arbitrary: fc.integer({ min: ZOMBIE_DOWNLOADS, max: 50_000_000 }), weight: 3 },
  { arbitrary: fc.integer({ min: 0, max: ZOMBIE_DOWNLOADS - 1 }), weight: 1 },
  { arbitrary: fc.constant(null), weight: 1 }
);

/** Publish age strictly older than STALE_DAYS, with weight just past the boundary. */
const stalePublishAgeMsArb: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.integer({ min: STALE_MS + 1, max: STALE_MS + 3 * MS_PER_DAY }), weight: 2 },
  { arbitrary: fc.constant(STALE_MS + 1), weight: 1 },
  { arbitrary: fc.integer({ min: STALE_MS + 1, max: 3653 * MS_PER_DAY }), weight: 2 }
);

type DeadOverride = Pick<PackageSignals, 'deprecatedMessage' | 'repoStatus'> & {
  publishAgeMs?: number;
};

/** One forced DEAD condition; dates stay non-null so only Requirement 1.1–1.5 rules apply. */
const deadOverrideArb: fc.Arbitrary<DeadOverride> = fc.oneof(
  fc.record({
    deprecatedMessage: fc.string({ minLength: 1, maxLength: 60 }),
    repoStatus: fc.constantFrom<PackageSignals['repoStatus']>('ok', 'archived', 'disabled', 'missing', 'unknown'),
  }),
  fc.record({ deprecatedMessage: fc.constant(null), repoStatus: fc.constant('archived' as const) }),
  fc.record({ deprecatedMessage: fc.constant(null), repoStatus: fc.constant('disabled' as const) }),
  fc.record({
    deprecatedMessage: fc.constant(null),
    repoStatus: fc.constant('missing' as const),
    publishAgeMs: stalePublishAgeMsArb,
  })
);

/** Signals guaranteed to meet a DEAD criterion, with downloads near/above the ZOMBIE threshold. */
const deadSignalsAndNowArb = fc
  .tuple(signalsAndNowArb, deadOverrideArb, zombieDownloadsArb)
  .map(([{ signals, now }, override, weeklyDownloads]) => {
    const { publishAgeMs, ...fields } = override;
    const lastPublishAt =
      publishAgeMs !== undefined ? new Date(now.getTime() - publishAgeMs) : signals.lastPublishAt;
    return {
      signals: { ...signals, ...fields, lastPublishAt, weeklyDownloads },
      now,
    };
  });

describe('Property 5: ZOMBIE implies DEAD conditions', () => {
  /**
   * **Validates: Requirements 1.5**
   *
   * Uniform generation: any signals classified as ZOMBIE meet a DEAD criterion
   * and have weeklyDownloads >= ZOMBIE_DOWNLOADS.
   */
  it('ZOMBIE verdicts always meet a DEAD criterion and the download threshold', () => {
    fc.assert(
      fc.property(signalsAndNowArb, ({ signals, now }) => {
        if (classify(signals, now).state !== 'ZOMBIE') return;
        expect(meetsDeadCriterion(signals, now)).toBe(true);
        expect(downloadsOf(signals)).toBeGreaterThanOrEqual(ZOMBIE_DOWNLOADS);
      }),
      { numRuns: 1000 }
    );
  });

  /**
   * **Validates: Requirements 1.5**
   *
   * Biased generation (forced DEAD condition, downloads around the threshold) so the
   * implication runs many times, plus the converse: DEAD + downloads >= ZOMBIE_DOWNLOADS ⇒ ZOMBIE.
   */
  it('with a forced DEAD condition, ZOMBIE holds exactly when downloads >= ZOMBIE_DOWNLOADS', () => {
    let zombies = 0;
    fc.assert(
      fc.property(deadSignalsAndNowArb, ({ signals, now }) => {
        expect(meetsDeadCriterion(signals, now)).toBe(true);
        const state = classify(signals, now).state;
        const highDownloads = downloadsOf(signals) >= ZOMBIE_DOWNLOADS;
        if (state === 'ZOMBIE') zombies++;
        expect(state).toBe(highDownloads ? 'ZOMBIE' : 'DEAD');
      }),
      { numRuns: 500 }
    );
    // The biased generator must actually exercise the ZOMBIE branch.
    expect(zombies).toBeGreaterThan(100);
  });

  /**
   * **Validates: Requirements 1.5**
   *
   * Converse for the null-publish case: Requirement 5.1 treats a null lastPublishAt as
   * infinitely old, so repoStatus "missing" + null lastPublishAt meets Requirement 1.4,
   * and with downloads >= ZOMBIE_DOWNLOADS the state must be ZOMBIE.
   */
  it('missing repo with null lastPublishAt and high downloads is ZOMBIE', () => {
    fc.assert(
      fc.property(
        signalsAndNowArb,
        fc.integer({ min: ZOMBIE_DOWNLOADS, max: 50_000_000 }),
        ({ signals, now }, weeklyDownloads) => {
          const s: PackageSignals = {
            ...signals,
            deprecatedMessage: null,
            repoStatus: 'missing',
            lastPublishAt: null,
            weeklyDownloads,
          };
          expect(meetsDeadCriterion(s, now)).toBe(true);
          expect(classify(s, now).state).toBe('ZOMBIE');
        }
      ),
      { numRuns: 100 }
    );
  });
});
