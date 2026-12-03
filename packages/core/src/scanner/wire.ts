import type {
  Dependency,
  EngineConstraint,
  LifecycleState,
  LifecycleVerdict,
  PackageSignals,
  PackageSignalsWire,
  PartialDependencyIdentity,
  Prescription,
  PrescriptionResult,
  RejectedCandidate,
  ScanErrorStage,
  ScanEvent,
  ScanEventWire,
  ScanSummary,
  ScanSummaryInput,
  ScanSummaryWire,
  ScanWarning,
  ScanWarningCode,
  ScanWarningSource,
} from '../types.js';

/**
 * Strict scanner wire format.
 *
 * Unknown object fields are STRIPPED deterministically: every validated object
 * is rebuilt from its known fields only. Missing/invalid required fields,
 * unknown discriminants, non-ISO dates and wrong types throw
 * InvalidScanWireError; nothing is coerced.
 */
export class InvalidScanWireError extends Error {
  constructor(
    readonly path: string,
    detail: string
  ) {
    super(`Invalid scan wire payload at ${path}: ${detail}`);
    this.name = 'InvalidScanWireError';
  }
}

type Obj = Record<string, unknown>;

const fail = (path: string, detail: string): never => {
  throw new InvalidScanWireError(path, detail);
};

const obj = (v: unknown, path: string): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : fail(path, 'expected object');
const str = (v: unknown, path: string): string =>
  typeof v === 'string' ? v : fail(path, 'expected string');
const bool = (v: unknown, path: string): boolean =>
  typeof v === 'boolean' ? v : fail(path, 'expected boolean');
const num = (v: unknown, path: string): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fail(path, 'expected finite number');
const count = (v: unknown, path: string): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : fail(path, 'expected non-negative integer');
const arr = <T>(v: unknown, path: string, item: (x: unknown, p: string) => T): T[] =>
  Array.isArray(v) ? v.map((x, i) => item(x, `${path}[${i}]`)) : fail(path, 'expected array');
const nullable = <T>(v: unknown, path: string, f: (x: unknown, p: string) => T): T | null =>
  v === null ? null : f(v, path);
const oneOf = <T extends string>(v: unknown, path: string, set: readonly T[]): T =>
  typeof v === 'string' && (set as readonly string[]).includes(v)
    ? (v as T)
    : fail(path, `expected one of ${set.join('|')}`);
const optional = <T>(o: Obj, key: string, path: string, f: (x: unknown, p: string) => T): T | undefined =>
  key in o && o[key] !== undefined ? f(o[key], `${path}.${key}`) : undefined;
const field = <T>(o: Obj, key: string, path: string, f: (x: unknown, p: string) => T): T =>
  key in o ? f(o[key], `${path}.${key}`) : fail(`${path}.${key}`, 'missing required field');

const STATES: readonly LifecycleState[] = ['ALIVE', 'DORMANT', 'DYING', 'DEAD', 'ZOMBIE'];
const STAGES: readonly ScanErrorStage[] = [
  'manifest', 'lockfile', 'version-resolution', 'npm', 'downloads', 'github', 'osv', 'prescription',
];
const WARNING_CODES: readonly ScanWarningCode[] = [
  'workspace-deferred', 'multiple-lockfiles', 'duplicate-dependency', 'optional-dependencies-ignored',
  'peer-dependencies-ignored', 'downloads-unavailable', 'github-token-missing', 'github-unsupported-host',
  'github-unavailable', 'osv-unavailable', 'prescription-failed', 'persistent-cache-read-failed',
  'persistent-cache-write-failed',
];
const WARNING_SOURCES: readonly ScanWarningSource[] = [
  'manifest', 'lockfile', 'downloads', 'github', 'osv', 'prescription', 'cache',
];
const E18E_SOURCES = ['e18e-preferred', 'e18e-native', 'e18e-micro'] as const;
const NPM_SOURCES = [...E18E_SOURCES, 'deprecation-message'] as const;
const REPO_STATUS = ['ok', 'archived', 'disabled', 'missing', 'unknown'] as const;
const SEVERITIES = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'UNKNOWN'] as const;

/** Canonical ISO check: the string must equal the ISO form of the Date it parses to. */
function isoToDate(v: unknown, path: string): Date {
  const s = str(v, path);
  const d = new Date(s);
  if (Number.isNaN(d.getTime()) || d.toISOString() !== s) fail(path, 'expected canonical ISO 8601 date string');
  return d;
}
const isoString = (v: unknown, path: string): string => {
  isoToDate(v, path);
  return v as string;
};
function dateToIso(v: unknown, path: string): string {
  return v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString() : fail(path, 'expected valid Date');
}

const strings = (v: unknown, p: string): string[] => arr(v, p, str);

function dependency(v: unknown, path: string): Dependency {
  const o = obj(v, path);
  return {
    name: field(o, 'name', path, str),
    range: field(o, 'range', path, str),
    resolvedVersion: field(o, 'resolvedVersion', path, str),
    kind: field(o, 'kind', path, (x, p) => oneOf(x, p, ['prod', 'dev'] as const)),
  };
}

function partialIdentity(v: unknown, path: string): PartialDependencyIdentity {
  const o = obj(v, path);
  const out: PartialDependencyIdentity = { name: field(o, 'name', path, str) };
  const range = optional(o, 'range', path, str);
  const resolvedVersion = optional(o, 'resolvedVersion', path, str);
  const kind = optional(o, 'kind', path, (x, p) => oneOf(x, p, ['prod', 'dev'] as const));
  if (range !== undefined) out.range = range;
  if (resolvedVersion !== undefined) out.resolvedVersion = resolvedVersion;
  if (kind !== undefined) out.kind = kind;
  return out;
}

function warning(v: unknown, path: string): ScanWarning {
  const o = obj(v, path);
  const out: ScanWarning = {
    code: field(o, 'code', path, (x, p) => oneOf(x, p, WARNING_CODES)),
    message: field(o, 'message', path, str),
  };
  const source = optional(o, 'source', path, (x, p) => oneOf(x, p, WARNING_SOURCES));
  if (source !== undefined) out.source = source;
  return out;
}

function verdict(v: unknown, path: string): LifecycleVerdict {
  const o = obj(v, path);
  return {
    state: field(o, 'state', path, (x, p) => oneOf(x, p, STATES)),
    score: field(o, 'score', path, num),
    reasons: field(o, 'reasons', path, strings),
    epitaph: field(o, 'epitaph', path, str),
  };
}

function engine(v: unknown, path: string): EngineConstraint {
  const o = obj(v, path);
  const ns = (x: unknown, p: string) => nullable(x, p, str);
  return {
    engine: field(o, 'engine', path, str),
    minVersion: field(o, 'minVersion', path, ns),
    maxVersion: field(o, 'maxVersion', path, ns),
  };
}

function prescription(v: unknown, path: string): Prescription {
  const o = obj(v, path);
  const kind = field(o, 'kind', path, (x, p) =>
    oneOf(x, p, ['upgrade', 'removal', 'native', 'snippet', 'npm', 'fork'] as const)
  );
  const ns = (x: unknown, p: string) => nullable(x, p, str);
  const reason = () => field(o, 'reason', path, str);
  const e18eSource = () => field(o, 'source', path, (x, p) => oneOf(x, p, E18E_SOURCES));
  switch (kind) {
    case 'upgrade':
      return {
        kind,
        source: field(o, 'source', path, (x, p) => oneOf(x, p, ['osv'] as const)),
        toVersion: field(o, 'toVersion', path, str),
        fixes: field(o, 'fixes', path, strings),
        unfixed: field(o, 'unfixed', path, strings),
        reason: reason(),
      };
    case 'removal':
      return {
        kind,
        source: e18eSource(),
        description: field(o, 'description', path, str),
        docsUrl: field(o, 'docsUrl', path, ns),
        reason: reason(),
      };
    case 'native':
      return {
        kind,
        source: e18eSource(),
        api: field(o, 'api', path, str),
        description: field(o, 'description', path, ns),
        docsUrl: field(o, 'docsUrl', path, ns),
        engines: field(o, 'engines', path, (x, p) => arr(x, p, engine)),
        reason: reason(),
      };
    case 'snippet':
      return {
        kind,
        source: e18eSource(),
        description: field(o, 'description', path, str),
        example: field(o, 'example', path, ns),
        docsUrl: field(o, 'docsUrl', path, ns),
        reason: reason(),
      };
    case 'npm': {
      const vd = field(o, 'verdict', path, verdict);
      if (vd.state === 'DEAD' || vd.state === 'ZOMBIE') fail(`${path}.verdict.state`, 'npm prescription verdict cannot be DEAD or ZOMBIE');
      return {
        kind,
        source: field(o, 'source', path, (x, p) => oneOf(x, p, NPM_SOURCES)),
        packageName: field(o, 'packageName', path, str),
        version: field(o, 'version', path, str),
        verdict: vd,
        weeklyDownloads: field(o, 'weeklyDownloads', path, (x, p) => nullable(x, p, num)),
        docsUrl: field(o, 'docsUrl', path, ns),
        reason: reason(),
      };
    }
    case 'fork':
      return {
        kind,
        source: field(o, 'source', path, (x, p) => oneOf(x, p, ['fallback'] as const)),
        cause: field(o, 'cause', path, (x, p) => oneOf(x, p, ['none-found', 'lookup-failed'] as const)),
        message: field(o, 'message', path, (x, p) =>
          oneOf(x, p, ['No known replacement yet', 'Replacement candidates could not be checked'] as const)
        ),
        reason: reason(),
      };
  }
}

function rejected(v: unknown, path: string): RejectedCandidate {
  const o = obj(v, path);
  return {
    packageName: field(o, 'packageName', path, str),
    source: field(o, 'source', path, (x, p) => oneOf(x, p, NPM_SOURCES)),
    reason: field(o, 'reason', path, (x, p) => oneOf(x, p, ['not-on-npm', 'dead', 'lookup-failed'] as const)),
    detail: field(o, 'detail', path, str),
  };
}

function prescriptionResult(v: unknown, path: string): PrescriptionResult {
  const o = obj(v, path);
  return {
    packageName: field(o, 'packageName', path, str),
    state: field(o, 'state', path, (x, p) => oneOf(x, p, STATES)),
    prescriptions: field(o, 'prescriptions', path, (x, p) => arr(x, p, prescription)),
    rejected: field(o, 'rejected', path, (x, p) => arr(x, p, rejected)),
    complete: field(o, 'complete', path, bool),
  };
}

function signalsWire(v: unknown, path: string): PackageSignalsWire {
  const o = obj(v, path);
  const isoOrNull = (x: unknown, p: string) => nullable(x, p, isoString);
  return {
    name: field(o, 'name', path, str),
    resolvedVersion: field(o, 'resolvedVersion', path, str),
    deprecatedMessage: field(o, 'deprecatedMessage', path, (x, p) => nullable(x, p, str)),
    lastPublishAt: field(o, 'lastPublishAt', path, isoOrNull),
    repoUrl: field(o, 'repoUrl', path, (x, p) => nullable(x, p, str)),
    repoStatus: field(o, 'repoStatus', path, (x, p) => oneOf(x, p, REPO_STATUS)),
    lastCommitAt: field(o, 'lastCommitAt', path, isoOrNull),
    weeklyDownloads: field(o, 'weeklyDownloads', path, (x, p) => nullable(x, p, num)),
    vulns: field(o, 'vulns', path, (x, p) =>
      arr(x, p, (y, q) => {
        const vo = obj(y, q);
        return {
          id: field(vo, 'id', q, str),
          severity: field(vo, 'severity', q, (a, b) => oneOf(a, b, SEVERITIES)),
          hasFix: field(vo, 'hasFix', q, bool),
          fixedVersion: field(vo, 'fixedVersion', q, (a, b) => nullable(a, b, str)),
        };
      })
    ),
    e18e: field(o, 'e18e', path, (x, p) =>
      nullable(x, p, (y, q) => {
        const eo = obj(y, q);
        return {
          kind: field(eo, 'kind', q, (a, b) => oneOf(a, b, ['preferred', 'native', 'micro'] as const)),
          replacements: field(eo, 'replacements', q, strings),
        };
      })
    ),
    fetchedAt: field(o, 'fetchedAt', path, isoString),
  };
}

/** Validates (and strips) a wire event. */
function eventWire(v: unknown, path = '$'): ScanEventWire {
  const o = obj(v, path);
  const type = field(o, 'type', path, (x, p) => oneOf(x, p, ['result', 'error'] as const));
  if (type === 'result') {
    return {
      type,
      dependency: field(o, 'dependency', path, dependency),
      signals: field(o, 'signals', path, signalsWire),
      verdict: field(o, 'verdict', path, verdict),
      prescriptions: field(o, 'prescriptions', path, prescriptionResult),
      warnings: field(o, 'warnings', path, (x, p) => arr(x, p, warning)),
      complete: field(o, 'complete', path, bool),
    };
  }
  return {
    type,
    dependency: field(o, 'dependency', path, partialIdentity),
    stage: field(o, 'stage', path, (x, p) => oneOf(x, p, STAGES)),
    code: field(o, 'code', path, str),
    message: field(o, 'message', path, str),
    retryable: field(o, 'retryable', path, bool),
  };
}

function summaryInput(v: unknown, path: string): ScanSummaryInput {
  const o = obj(v, path);
  const type = field(o, 'type', path, (x, p) => oneOf(x, p, ['local', 'github'] as const));
  return type === 'local'
    ? { type, root: field(o, 'root', path, str) }
    : { type, owner: field(o, 'owner', path, str), repo: field(o, 'repo', path, str) };
}

function summaryWire(v: unknown, path = '$'): ScanSummaryWire {
  const o = obj(v, path);
  const sc = (x: unknown, p: string): Record<LifecycleState, number> => {
    const so = obj(x, p);
    return {
      ALIVE: field(so, 'ALIVE', p, count),
      DORMANT: field(so, 'DORMANT', p, count),
      DYING: field(so, 'DYING', p, count),
      DEAD: field(so, 'DEAD', p, count),
      ZOMBIE: field(so, 'ZOMBIE', p, count),
    };
  };
  return {
    input: field(o, 'input', path, summaryInput),
    evaluationTime: field(o, 'evaluationTime', path, isoString),
    totalDependencies: field(o, 'totalDependencies', path, count),
    resultCount: field(o, 'resultCount', path, count),
    errorCount: field(o, 'errorCount', path, count),
    stateCounts: field(o, 'stateCounts', path, sc),
    warnings: field(o, 'warnings', path, (x, p) => arr(x, p, warning)),
    complete: field(o, 'complete', path, bool),
  };
}

export function packageSignalsToWire(s: PackageSignals): PackageSignalsWire {
  const p = 'signals';
  return {
    ...s,
    lastPublishAt: s.lastPublishAt === null ? null : dateToIso(s.lastPublishAt, `${p}.lastPublishAt`),
    lastCommitAt: s.lastCommitAt === null ? null : dateToIso(s.lastCommitAt, `${p}.lastCommitAt`),
    fetchedAt: dateToIso(s.fetchedAt, `${p}.fetchedAt`),
  };
}

/** Canonical event -> JSON-safe wire value (validated; extra fields stripped). */
export function serializeScanEvent(event: ScanEvent): ScanEventWire {
  if (event.type === 'result') {
    return eventWire({ ...event, signals: packageSignalsToWire(event.signals) });
  }
  return eventWire(event);
}

/** Unknown wire value -> canonical event with Date instances. Throws InvalidScanWireError. */
export function parseScanEvent(value: unknown): ScanEvent {
  const w = eventWire(value);
  if (w.type === 'error') return w;
  const { signals: s } = w;
  return {
    ...w,
    signals: {
      ...s,
      lastPublishAt: s.lastPublishAt === null ? null : isoToDate(s.lastPublishAt, 'signals.lastPublishAt'),
      lastCommitAt: s.lastCommitAt === null ? null : isoToDate(s.lastCommitAt, 'signals.lastCommitAt'),
      fetchedAt: isoToDate(s.fetchedAt, 'signals.fetchedAt'),
    },
  };
}

export function serializeScanSummary(summary: ScanSummary): ScanSummaryWire {
  return summaryWire({ ...summary, evaluationTime: dateToIso(summary.evaluationTime, 'evaluationTime') });
}

export function parseScanSummary(value: unknown): ScanSummary {
  const w = summaryWire(value);
  return { ...w, evaluationTime: isoToDate(w.evaluationTime, 'evaluationTime') };
}

/** Names used in the design document. */
export const parseScanEventWire = parseScanEvent;
export const parseScanSummaryWire = parseScanSummary;
/** Validates an unknown wire signals value into canonical PackageSignals (Dates revived). */
export function parsePackageSignalsWire(value: unknown): PackageSignals {
  const s = signalsWire(value, 'signals');
  return {
    ...s,
    lastPublishAt: s.lastPublishAt === null ? null : isoToDate(s.lastPublishAt, 'signals.lastPublishAt'),
    lastCommitAt: s.lastCommitAt === null ? null : isoToDate(s.lastCommitAt, 'signals.lastCommitAt'),
    fetchedAt: isoToDate(s.fetchedAt, 'signals.fetchedAt'),
  };
}
