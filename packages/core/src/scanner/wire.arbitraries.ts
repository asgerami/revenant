// Test-only generators; excluded from dist by tsconfig ("**/*.arbitraries.ts").
import fc from 'fast-check';
import type {
  Dependency,
  EngineConstraint,
  LifecycleState,
  LifecycleVerdict,
  PackageSignals,
  PartialDependencyIdentity,
  Prescription,
  PrescriptionResult,
  ScanErrorEvent,
  ScanErrorStage,
  ScanEvent,
  ScanResultEvent,
  ScanSummary,
  ScanWarning,
  ScanWarningCode,
  ScanWarningSource,
} from '../types.js';

export const ALL_STATES: LifecycleState[] = ['ALIVE', 'DORMANT', 'DYING', 'DEAD', 'ZOMBIE'];
export const ALL_STAGES: ScanErrorStage[] = [
  'manifest', 'lockfile', 'version-resolution', 'npm', 'downloads', 'github', 'osv', 'prescription',
];
export const ALL_WARNING_CODES: ScanWarningCode[] = [
  'workspace-deferred', 'multiple-lockfiles', 'duplicate-dependency', 'optional-dependencies-ignored',
  'peer-dependencies-ignored', 'downloads-unavailable', 'github-token-missing', 'github-unsupported-host',
  'github-unavailable', 'osv-unavailable', 'prescription-failed', 'persistent-cache-read-failed',
  'persistent-cache-write-failed',
];
const WARNING_SOURCES: ScanWarningSource[] = ['manifest', 'lockfile', 'downloads', 'github', 'osv', 'prescription', 'cache'];

const text = fc.string({ maxLength: 20 });
const nullableText = fc.option(text, { nil: null });
const date = fc.date({ min: new Date('1970-01-01T00:00:00.000Z'), max: new Date('2100-01-01T00:00:00.000Z'), noInvalidDate: true });
const nullableDate = fc.option(date, { nil: null });
const num = fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (n === 0 ? 0 : n)); // JSON drops -0
const count = fc.nat({ max: 100000 });

export const stateArb = fc.constantFrom(...ALL_STATES);
export const verdictArb: fc.Arbitrary<LifecycleVerdict> = fc.record({
  state: stateArb,
  score: num,
  reasons: fc.array(text, { maxLength: 3 }),
  epitaph: text,
});
const aliveVerdictArb = verdictArb.map((v) => (v.state === 'DEAD' || v.state === 'ZOMBIE' ? { ...v, state: 'ALIVE' as const } : v));

export const warningArb: fc.Arbitrary<ScanWarning> = fc
  .record({
    code: fc.constantFrom(...ALL_WARNING_CODES),
    message: text,
    source: fc.option(fc.constantFrom(...WARNING_SOURCES), { nil: undefined }),
  })
  .map(({ source, ...rest }) => (source === undefined ? rest : { ...rest, source }));

const e18eSource = fc.constantFrom('e18e-preferred', 'e18e-native', 'e18e-micro' as const);
const engineArb: fc.Arbitrary<EngineConstraint> = fc.record({ engine: text, minVersion: nullableText, maxVersion: nullableText });

export const prescriptionArb: fc.Arbitrary<Prescription> = fc.oneof(
  fc.record({ kind: fc.constant('upgrade' as const), source: fc.constant('osv' as const), toVersion: text, fixes: fc.array(text, { maxLength: 3 }), unfixed: fc.array(text, { maxLength: 3 }), reason: text }),
  fc.record({ kind: fc.constant('removal' as const), source: e18eSource, description: text, docsUrl: nullableText, reason: text }),
  fc.record({ kind: fc.constant('native' as const), source: e18eSource, api: text, description: nullableText, docsUrl: nullableText, engines: fc.array(engineArb, { maxLength: 3 }), reason: text }),
  fc.record({ kind: fc.constant('snippet' as const), source: e18eSource, description: text, example: nullableText, docsUrl: nullableText, reason: text }),
  fc.record({
    kind: fc.constant('npm' as const),
    source: fc.constantFrom('e18e-preferred', 'e18e-native', 'e18e-micro', 'deprecation-message' as const),
    packageName: text,
    version: text,
    verdict: aliveVerdictArb,
    weeklyDownloads: fc.option(num, { nil: null }),
    docsUrl: nullableText,
    reason: text,
  }),
  fc.record({
    kind: fc.constant('fork' as const),
    source: fc.constant('fallback' as const),
    cause: fc.constantFrom('none-found', 'lookup-failed' as const),
    message: fc.constantFrom('No known replacement yet', 'Replacement candidates could not be checked' as const),
    reason: text,
  })
) as fc.Arbitrary<Prescription>;

const prescriptionResultArb: fc.Arbitrary<PrescriptionResult> = fc.record({
  packageName: text,
  state: stateArb,
  prescriptions: fc.array(prescriptionArb, { maxLength: 3 }),
  rejected: fc.array(
    fc.record({
      packageName: text,
      source: fc.constantFrom('e18e-preferred', 'e18e-native', 'e18e-micro', 'deprecation-message' as const),
      reason: fc.constantFrom('not-on-npm', 'dead', 'lookup-failed' as const),
      detail: text,
    }),
    { maxLength: 2 }
  ),
  complete: fc.boolean(),
});

const dependencyArb: fc.Arbitrary<Dependency> = fc.record({ name: text, range: text, resolvedVersion: text, kind: fc.constantFrom('prod', 'dev' as const) });

export const signalsArb: fc.Arbitrary<PackageSignals> = fc.record({
  name: text,
  resolvedVersion: text,
  deprecatedMessage: nullableText,
  lastPublishAt: nullableDate,
  repoUrl: nullableText,
  repoStatus: fc.constantFrom('ok', 'archived', 'disabled', 'missing', 'unknown' as const),
  lastCommitAt: nullableDate,
  weeklyDownloads: fc.option(num, { nil: null }),
  vulns: fc.array(
    fc.record({ id: text, severity: fc.constantFrom('LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'UNKNOWN' as const), hasFix: fc.boolean(), fixedVersion: nullableText }),
    { maxLength: 3 }
  ),
  e18e: fc.option(fc.record({ kind: fc.constantFrom('preferred', 'native', 'micro' as const), replacements: fc.array(text, { maxLength: 3 }) }), { nil: null }),
  fetchedAt: date,
});

export const resultEventArb: fc.Arbitrary<ScanResultEvent> = fc.record({
  type: fc.constant('result' as const),
  dependency: dependencyArb,
  signals: signalsArb,
  verdict: verdictArb,
  prescriptions: prescriptionResultArb,
  warnings: fc.array(warningArb, { maxLength: 3 }),
  complete: fc.boolean(),
});

const identityArb: fc.Arbitrary<PartialDependencyIdentity> = fc
  .record({ name: text, range: fc.option(text, { nil: undefined }), resolvedVersion: fc.option(text, { nil: undefined }), kind: fc.option(fc.constantFrom('prod', 'dev' as const), { nil: undefined }) })
  .map(({ name, range, resolvedVersion, kind }) => ({
    name,
    ...(range !== undefined ? { range } : {}),
    ...(resolvedVersion !== undefined ? { resolvedVersion } : {}),
    ...(kind !== undefined ? { kind } : {}),
  }));

export const errorEventArb: fc.Arbitrary<ScanErrorEvent> = fc.record({
  type: fc.constant('error' as const),
  dependency: identityArb,
  stage: fc.constantFrom(...ALL_STAGES),
  code: text,
  message: text,
  retryable: fc.boolean(),
});

export const scanEventArb: fc.Arbitrary<ScanEvent> = fc.oneof(resultEventArb, errorEventArb);

export const summaryArb: fc.Arbitrary<ScanSummary> = fc.record({
  input: fc.oneof(
    fc.record({ type: fc.constant('local' as const), root: text }),
    fc.record({ type: fc.constant('github' as const), owner: text, repo: text })
  ),
  evaluationTime: date,
  totalDependencies: count,
  resultCount: count,
  errorCount: count,
  stateCounts: fc.record({ ALIVE: count, DORMANT: count, DYING: count, DEAD: count, ZOMBIE: count }),
  warnings: fc.array(warningArb, { maxLength: 3 }),
  complete: fc.boolean(),
});
