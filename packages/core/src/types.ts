// Lifecycle types - single source of truth

export type LifecycleState = 'ALIVE' | 'DORMANT' | 'DYING' | 'DEAD' | 'ZOMBIE';

export interface LifecycleVerdict {
  state: LifecycleState;
  score: number;
  reasons: string[];
  epitaph: string;
}

export interface PackageSignals {
  name: string;
  resolvedVersion: string;
  deprecatedMessage: string | null;
  lastPublishAt: Date | null;
  repoUrl: string | null;
  repoStatus: 'ok' | 'archived' | 'disabled' | 'missing' | 'unknown';
  lastCommitAt: Date | null;
  weeklyDownloads: number | null;
  vulns: {
    id: string;
    severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';
    hasFix: boolean;
    /** Lowest OSV `fixed` version above resolvedVersion for this package; null if none. */
    fixedVersion: string | null;
  }[];
  e18e: { kind: 'preferred' | 'native' | 'micro'; replacements: string[] } | null;
  fetchedAt: Date;
}

export interface Dependency {
  name: string;
  range: string;
  resolvedVersion: string;
  kind: 'prod' | 'dev';
}

// Prescription types (blueprint section 5)

/** The e18e manifest a prescription or candidate came from. */
export type E18ePrescriptionSource = 'e18e-preferred' | 'e18e-native' | 'e18e-micro';
/** Where an npm replacement candidate was proposed. */
export type NpmCandidateSource = E18ePrescriptionSource | 'deprecation-message';
/** Where any prescription came from. */
export type PrescriptionSource = NpmCandidateSource | 'osv' | 'fallback';

/** Runtime version bounds for a native API; absent bounds are null. */
export interface EngineConstraint {
  engine: string; // e.g. "nodejs", "chrome", "bun"
  minVersion: string | null;
  maxVersion: string | null;
}

/** Upgrade the package itself to a version that fixes known vulnerabilities. */
export interface UpgradePrescription {
  kind: 'upgrade';
  source: 'osv';
  toVersion: string;
  fixes: string[]; // vuln IDs fixed by toVersion
  unfixed: string[]; // vuln IDs with no known fixed version
  reason: string;
}

/** Drop the dependency; no replacement is needed. */
export interface RemovalPrescription {
  kind: 'removal';
  source: E18ePrescriptionSource;
  description: string;
  docsUrl: string | null;
  reason: string;
}

/** Replace the dependency with a platform or framework built-in. */
export interface NativePrescription {
  kind: 'native';
  source: E18ePrescriptionSource;
  api: string; // e18e ID ("fetch", "Object.assign") or module ("node:fs", "Teleport")
  description: string | null;
  docsUrl: string | null;
  engines: EngineConstraint[];
  reason: string;
}

/** Replace the dependency with a short inline code snippet. */
export interface SnippetPrescription {
  kind: 'snippet';
  source: E18ePrescriptionSource;
  description: string;
  example: string | null;
  docsUrl: string | null;
  reason: string;
}

/** Replace the dependency with another npm package that was checked and is not DEAD or ZOMBIE. */
export interface NpmPrescription {
  kind: 'npm';
  source: NpmCandidateSource;
  packageName: string;
  version: string; // the latest version that was classified
  verdict: LifecycleVerdict; // state is ALIVE, DORMANT, or DYING
  weeklyDownloads: number | null;
  docsUrl: string | null;
  reason: string;
}

/** Fallback when nothing else applies: fork and patch the package. */
export interface ForkPrescription {
  kind: 'fork';
  source: 'fallback';
  cause: 'none-found' | 'lookup-failed';
  message: 'No known replacement yet' | 'Replacement candidates could not be checked';
  reason: string;
}

/** One recommendation for a DEAD, ZOMBIE, or DYING package. */
export type Prescription =
  | UpgradePrescription
  | RemovalPrescription
  | NativePrescription
  | SnippetPrescription
  | NpmPrescription
  | ForkPrescription;

/** An npm candidate that was not suggested, and why. */
export interface RejectedCandidate {
  packageName: string;
  source: NpmCandidateSource;
  reason: 'not-on-npm' | 'dead' | 'lookup-failed';
  detail: string;
}

/** Output of the prescriber for one package. */
export interface PrescriptionResult {
  packageName: string;
  state: LifecycleState;
  prescriptions: Prescription[]; // index 0 is the first recommendation
  rejected: RejectedCandidate[]; // in candidate order
  complete: boolean; // false when any candidate lookup failed
}

// Scanner types

/** Explicit source selected by a scanner caller. */
export type ScanInput =
  | { type: 'local'; path: string }
  | { type: 'github'; repo: string };

export type ScanWarningCode =
  | 'workspace-deferred'
  | 'multiple-lockfiles'
  | 'duplicate-dependency'
  | 'optional-dependencies-ignored'
  | 'peer-dependencies-ignored'
  | 'downloads-unavailable'
  | 'github-token-missing'
  | 'github-unsupported-host'
  | 'github-unavailable'
  | 'osv-unavailable'
  | 'prescription-failed'
  | 'persistent-cache-read-failed'
  | 'persistent-cache-write-failed';

export type ScanWarningSource =
  | 'manifest'
  | 'lockfile'
  | 'downloads'
  | 'github'
  | 'osv'
  | 'prescription'
  | 'cache';

/** A non-fatal omission or degraded scanner operation. */
export interface ScanWarning {
  code: ScanWarningCode;
  message: string;
  source?: ScanWarningSource;
}

export type ScanErrorStage =
  | 'manifest'
  | 'lockfile'
  | 'version-resolution'
  | 'npm'
  | 'downloads'
  | 'github'
  | 'osv'
  | 'prescription';

/** Dependency fields known at the point where a terminal error occurs. */
export interface PartialDependencyIdentity {
  name: string;
  range?: string;
  resolvedVersion?: string;
  kind?: 'prod' | 'dev';
}

export interface ScanResultEvent {
  type: 'result';
  dependency: Dependency;
  signals: PackageSignals;
  verdict: LifecycleVerdict;
  prescriptions: PrescriptionResult;
  warnings: ScanWarning[];
  complete: boolean;
}

export interface ScanErrorEvent {
  type: 'error';
  dependency: PartialDependencyIdentity;
  stage: ScanErrorStage;
  /** Open-ended so future source-specific codes do not break consumers. */
  code: string;
  message: string;
  retryable: boolean;
}

export type ScanEvent = ScanResultEvent | ScanErrorEvent;

export type ScanSummaryInput =
  | { type: 'local'; root: string }
  | { type: 'github'; owner: string; repo: string };

export interface ScanSummary {
  input: ScanSummaryInput;
  evaluationTime: Date;
  totalDependencies: number;
  resultCount: number;
  errorCount: number;
  stateCounts: Record<LifecycleState, number>;
  warnings: ScanWarning[];
  complete: boolean;
}

export type RecognizedRepositoryFile =
  | 'package.json'
  | 'pnpm-lock.yaml'
  | 'package-lock.json'
  | 'yarn.lock'
  | 'pnpm-workspace.yaml';

/** Source-neutral repository contents consumed by the scanner engine. */
export interface LoadedRepository {
  identity: ScanSummaryInput;
  files: ReadonlyMap<RecognizedRepositoryFile, string>;
  warnings: readonly ScanWarning[];
}

/** Preserves authoritative absence separately from operational source failure. */
export type SourceOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'not-found'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string; retryable: boolean };

// JSON-safe scanner wire types. Scanner serializers validate these at runtime.

/** PackageSignals with every Date represented as a canonical ISO string. */
export interface PackageSignalsWire {
  name: string;
  resolvedVersion: string;
  deprecatedMessage: string | null;
  lastPublishAt: string | null;
  repoUrl: string | null;
  repoStatus: 'ok' | 'archived' | 'disabled' | 'missing' | 'unknown';
  lastCommitAt: string | null;
  weeklyDownloads: number | null;
  vulns: Array<{
    id: string;
    severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';
    hasFix: boolean;
    fixedVersion: string | null;
  }>;
  e18e: {
    kind: 'preferred' | 'native' | 'micro';
    replacements: string[];
  } | null;
  fetchedAt: string;
}

export interface ScanResultEventWire {
  type: 'result';
  dependency: Dependency;
  signals: PackageSignalsWire;
  verdict: LifecycleVerdict;
  prescriptions: PrescriptionResult;
  warnings: ScanWarning[];
  complete: boolean;
}

export interface ScanErrorEventWire {
  type: 'error';
  dependency: PartialDependencyIdentity;
  stage: ScanErrorStage;
  code: string;
  message: string;
  retryable: boolean;
}

export type ScanEventWire = ScanResultEventWire | ScanErrorEventWire;

export interface ScanSummaryWire {
  input: ScanSummaryInput;
  evaluationTime: string;
  totalDependencies: number;
  resultCount: number;
  errorCount: number;
  stateCounts: Record<LifecycleState, number>;
  warnings: ScanWarning[];
  complete: boolean;
}
