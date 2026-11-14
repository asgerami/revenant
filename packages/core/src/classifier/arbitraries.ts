/**
 * Shared fast-check generators for classifier property tests.
 *
 * Test-only module: import it from `*.pbt.test.ts` files, never from runtime code.
 *
 * Stable exports (other property tests depend on these names and shapes):
 * - `DAY_MS`              milliseconds per day, matching `helpers.daysSince`.
 * - `nowArb`              evaluation timestamp in [2020-01-01, 2030-01-01], never an invalid Date.
 * - `severityArb`         every vulnerability severity.
 * - `repoStatusArb`       every `repoStatus` value.
 * - `vulnArb`             one vulnerability entry, any severity, either `hasFix` value;
 *                         `fixedVersion` is non-null only when `hasFix` is true.
 * - `vulnsArb`            0..6 vulnerabilities.
 * - `ageMsArb`            an age in ms (positive = in the past), biased toward rule boundaries.
 * - `relativeDateArb(now)` `Date | null` built from `ageMsArb` relative to `now`.
 * - `signalsArb(now)`     a full `PackageSignals` whose dates are relative to `now`.
 * - `signalsAndNowArb`    `{ signals, now }` pair; preferred entry point for most properties.
 *
 * Dates are generated as ages relative to `now` so every lifecycle state is reachable
 * and the STALE_DAYS (730), 1-year, and 5-year boundaries get extra weight.
 */
import fc from 'fast-check';
import type { PackageSignals } from '../types.js';
import { STALE_DAYS, ZOMBIE_DOWNLOADS } from './index.js';

type Vuln = PackageSignals['vulns'][number];
type RepoStatus = PackageSignals['repoStatus'];
type Severity = Vuln['severity'];
type E18e = NonNullable<PackageSignals['e18e']>;

/** Milliseconds per day, the same constant `daysSince` uses. */
export const DAY_MS = 1000 * 60 * 60 * 24;

const YEAR_DAYS = 365.25;

/** Evaluation timestamp between 2020-01-01 and 2030-01-01 (no NaN dates). */
export const nowArb: fc.Arbitrary<Date> = fc.date({
  min: new Date('2020-01-01T00:00:00.000Z'),
  max: new Date('2030-01-01T00:00:00.000Z'),
  noInvalidDate: true,
});

/** Every vulnerability severity. */
export const severityArb: fc.Arbitrary<Severity> = fc.constantFrom<Severity>(
  'LOW',
  'MODERATE',
  'HIGH',
  'CRITICAL',
  'UNKNOWN'
);

/** Every repository status. */
export const repoStatusArb: fc.Arbitrary<RepoStatus> = fc.constantFrom<RepoStatus>(
  'ok',
  'archived',
  'disabled',
  'missing',
  'unknown'
);

/** A plain `MAJOR.MINOR.PATCH` string used as a vulnerability's fixed version. */
const fixedVersionStringArb: fc.Arbitrary<string> = fc
  .tuple(fc.nat(30), fc.nat(30), fc.nat(30))
  .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);

/**
 * A single vulnerability with any severity and either `hasFix` value.
 * `fixedVersion` is non-null only when `hasFix` is true (parser invariant).
 */
export const vulnArb: fc.Arbitrary<Vuln> = fc
  .record({
    id: fc.oneof(
      fc.integer({ min: 1, max: 0xfffff }).map((n) => `GHSA-${n.toString(36)}`),
      fc.integer({ min: 1, max: 99_999 }).map((n) => `CVE-2023-${n}`),
      fc.string({ minLength: 1, maxLength: 24 })
    ),
    severity: severityArb,
    hasFix: fc.boolean(),
    fixedVersion: fc.option(fixedVersionStringArb, { nil: null }),
  })
  .map((v) => (v.hasFix ? v : { ...v, fixedVersion: null }));

/** Between 0 and 6 vulnerabilities. */
export const vulnsArb: fc.Arbitrary<Vuln[]> = fc.array(vulnArb, {
  minLength: 0,
  maxLength: 6,
});

/**
 * Age in whole days plus a sub-day ms remainder, so the generator can land exactly on
 * a boundary (remainder 0) or a hair either side of it.
 */
function ageAround(minDays: number, maxDays: number): fc.Arbitrary<number> {
  return fc
    .tuple(
      fc.integer({ min: minDays, max: maxDays }),
      fc.integer({ min: 0, max: DAY_MS - 1 })
    )
    .map(([days, remainderMs]) => days * DAY_MS + remainderMs);
}

/**
 * An age in milliseconds (positive = in the past, negative = slightly in the future).
 * Spans ~10 years before `now` up to 30 days after, with extra weight near
 * STALE_DAYS (730), 1 year (365.25 days), and 5 years (1826.25 days).
 */
export const ageMsArb: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: ageAround(-30, 3653), weight: 4 },
  { arbitrary: ageAround(STALE_DAYS - 3, STALE_DAYS + 3), weight: 2 },
  { arbitrary: fc.constant(STALE_DAYS * DAY_MS), weight: 1 },
  { arbitrary: ageAround(Math.floor(YEAR_DAYS) - 3, Math.ceil(YEAR_DAYS) + 3), weight: 1 },
  {
    arbitrary: ageAround(Math.floor(5 * YEAR_DAYS) - 3, Math.ceil(5 * YEAR_DAYS) + 3),
    weight: 1,
  }
);

/** `null` or a date `ageMsArb` before `now`. */
export function relativeDateArb(now: Date): fc.Arbitrary<Date | null> {
  return fc.option(
    ageMsArb.map((ageMs) => new Date(now.getTime() - ageMs)),
    { nil: null, freq: 6 }
  );
}

/** `null` or 0..~10M weekly downloads, weighted around ZOMBIE_DOWNLOADS (100,000). */
const weeklyDownloadsArb: fc.Arbitrary<number | null> = fc.option(
  fc.oneof(
    { arbitrary: fc.integer({ min: 0, max: 10_000_000 }), weight: 3 },
    {
      arbitrary: fc.integer({ min: ZOMBIE_DOWNLOADS - 10, max: ZOMBIE_DOWNLOADS + 10 }),
      weight: 2,
    },
    { arbitrary: fc.constantFrom(ZOMBIE_DOWNLOADS - 1, ZOMBIE_DOWNLOADS), weight: 1 }
  ),
  { nil: null, freq: 6 }
);

/** `null` or a non-empty deprecation message (lengths cross the 50-char epitaph cut). */
const deprecatedMessageArb: fc.Arbitrary<string | null> = fc.option(
  fc.string({ minLength: 1, maxLength: 120 }),
  { nil: null, freq: 2 }
);

const repoUrlArb: fc.Arbitrary<string | null> = fc.option(
  fc.oneof(fc.webUrl(), fc.string()),
  { nil: null }
);

const e18eArb: fc.Arbitrary<E18e | null> = fc.option(
  fc.record({
    kind: fc.constantFrom<E18e['kind']>('preferred', 'native', 'micro'),
    replacements: fc.array(fc.string({ minLength: 1, maxLength: 30 }), { maxLength: 4 }),
  }),
  { nil: null }
);

const nameArb: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
  fc
    .tuple(fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/), fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/))
    .map(([scope, pkg]) => `@${scope}/${pkg}`)
);

const versionArb: fc.Arbitrary<string> = fc
  .tuple(fc.nat(30), fc.nat(30), fc.nat(30))
  .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);

/**
 * Signals with ages instead of dates. Kept independent of `now` so that
 * `signalsAndNowArb` shrinks `now` and the signals separately.
 */
interface SignalsShape {
  name: string;
  resolvedVersion: string;
  deprecatedMessage: string | null;
  lastPublishAgeMs: number | null;
  repoUrl: string | null;
  repoStatus: RepoStatus;
  lastCommitAgeMs: number | null;
  weeklyDownloads: number | null;
  vulns: Vuln[];
  e18e: E18e | null;
}

const signalsShapeArb: fc.Arbitrary<SignalsShape> = fc.record({
  name: nameArb,
  resolvedVersion: versionArb,
  deprecatedMessage: deprecatedMessageArb,
  lastPublishAgeMs: fc.option(ageMsArb, { nil: null, freq: 6 }),
  repoUrl: repoUrlArb,
  repoStatus: repoStatusArb,
  lastCommitAgeMs: fc.option(ageMsArb, { nil: null, freq: 6 }),
  weeklyDownloads: weeklyDownloadsArb,
  vulns: vulnsArb,
  e18e: e18eArb,
});

function toSignals(shape: SignalsShape, now: Date): PackageSignals {
  const at = (ageMs: number | null): Date | null =>
    ageMs === null ? null : new Date(now.getTime() - ageMs);
  return {
    name: shape.name,
    resolvedVersion: shape.resolvedVersion,
    deprecatedMessage: shape.deprecatedMessage,
    lastPublishAt: at(shape.lastPublishAgeMs),
    repoUrl: shape.repoUrl,
    repoStatus: shape.repoStatus,
    lastCommitAt: at(shape.lastCommitAgeMs),
    weeklyDownloads: shape.weeklyDownloads,
    vulns: shape.vulns,
    e18e: shape.e18e,
    fetchedAt: new Date(now.getTime()),
  };
}

/** Full `PackageSignals` with dates relative to a fixed `now`. */
export function signalsArb(now: Date): fc.Arbitrary<PackageSignals> {
  return signalsShapeArb.map((shape) => toSignals(shape, now));
}

/** `{ signals, now }` pair. Preferred entry point for classifier properties. */
export const signalsAndNowArb: fc.Arbitrary<{ signals: PackageSignals; now: Date }> = fc
  .tuple(nowArb, signalsShapeArb)
  .map(([now, shape]) => ({ signals: toSignals(shape, now), now }));
