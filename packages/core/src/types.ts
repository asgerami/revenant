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
