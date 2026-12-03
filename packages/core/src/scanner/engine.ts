// Source-neutral progressive scanner engine.
import semver from 'semver';
import { MemoryCache, type JsonValue, type PersistentCache } from '../cache.js';
import { classify as defaultClassify } from '../classifier/index.js';
import { createLockfileResolver, selectLockfile, type DirectLockfileResolver } from '../lockfile/index.js';
import { prescribe as defaultPrescribe, createNpmCandidateFetcher, type CandidateFetcher } from '../prescriber/index.js';
import type { PrescribeDeps } from '../prescriber/index.js';
import { fetchGitHubReposDetailed, type GitHubRepoData } from '../sources/github/fetcher.js';
import { parseGitHubOutcome } from '../sources/github/parser.js';
import { loadE18eIndex } from '../sources/e18e/fetcher.js';
import { lookupE18e, type E18eIndex } from '../sources/e18e/parser.js';
import {
  fetchNpmLatestDetailed,
  fetchNpmMetadataDetailed,
  type NpmLatestMetadata,
  type NpmPackageMetadata,
} from '../sources/npm/fetcher.js';
import { combineNpmSignals, type NpmSignals } from '../sources/npm/parser.js';
import { fetchNpmDownloadsBulkDetailed } from '../sources/npm-downloads/fetcher.js';
import { fetchOSVVulnerabilitiesBatchDetailed, type OSVVulnerability } from '../sources/osv/fetcher.js';
import { parseOSVVulnerabilities } from '../sources/osv/parser.js';
import type { SourceOutcome } from '../sources/outcome.js';
import type {
  Dependency,
  LifecycleVerdict,
  LoadedRepository,
  PackageSignals,
  PartialDependencyIdentity,
  PrescriptionResult,
  ScanErrorEvent,
  ScanEvent,
  ScanSummary,
  ScanWarning,
} from '../types.js';
import { createDependencyErrorEvent, createScanWarning, sanitizeScanMessage } from './errors.js';
import { parsePackageManifest } from './manifest.js';
import { createGuardedPersistentCache, createPackageSignalsCache, packageSignalsCacheKey } from './persistent.js';
import {
  AccountingSet,
  AsyncQueue,
  buildSummary,
  createLimiter,
  emptySummaryState,
  realScheduler,
  reduceSummary,
  runPool,
  type Scheduler,
} from './primitives.js';
import { classifyDependencySpec, resolvePublishedVersion } from './version-resolution.js';

export const DEFAULT_NPM_CONCURRENCY = 8;
export const DEFAULT_BATCH_SIZE = 50;
export const DEFAULT_FLUSH_INTERVAL_MS = 25;
export const DEFAULT_MAX_BATCHES_IN_FLIGHT = 2;
export const DEFAULT_FINALIZE_CONCURRENCY = 8;
export const DEFAULT_GITHUB_BATCH_SIZE = 50;

/** Injectable I/O and collaborators. Everything defaults to the real implementation. */
export interface ScannerDeps {
  fetchNpmMetadata(name: string, signal?: AbortSignal): Promise<SourceOutcome<NpmPackageMetadata>>;
  fetchNpmLatest(name: string, signal?: AbortSignal): Promise<SourceOutcome<NpmLatestMetadata>>;
  fetchDownloads(names: string[], signal?: AbortSignal): Promise<Map<string, SourceOutcome<number>>>;
  fetchGitHub(
    urls: string[],
    token: string | undefined,
    signal?: AbortSignal
  ): Promise<Map<string, SourceOutcome<GitHubRepoData>>>;
  fetchOsv(
    records: Array<{ name: string; version: string }>,
    signal?: AbortSignal
  ): Promise<Map<string, SourceOutcome<OSVVulnerability[]>>>;
  classify(signals: PackageSignals, now: Date): LifecycleVerdict;
  prescribe(signals: PackageSignals, now: Date, deps: PrescribeDeps): Promise<PrescriptionResult>;
  e18eIndex?: E18eIndex;
  candidateFetcher?: CandidateFetcher;
  scheduler: Scheduler;
  /** In-memory aggregate cache keyed `name@version`; only complete records are stored. */
  cache: MemoryCache<PackageSignals>;
}

export interface ScanOptions {
  githubToken?: string;
  signal?: AbortSignal;
  flushIntervalMs?: number;
  /** Evaluation time (a Date or a clock read exactly once at scan start). */
  now?: Date | (() => Date);
  npmConcurrency?: number;
  batchSize?: number;
  githubBatchSize?: number;
  maxBatchesInFlight?: number;
  finalizeConcurrency?: number;
  deps?: Partial<ScannerDeps>;
  /** Optional JSON store (e.g. Postgres) behind the in-memory aggregate cache. Fail-open and time-bounded. */
  persistentCache?: PersistentCache<JsonValue>;
  /** Per-operation bound for the persistent cache (default 1500 ms). */
  persistentCacheTimeoutMs?: number;
}

const defaultCache = new MemoryCache<PackageSignals>();
const timeoutOption = (o: ScanOptions): { timeoutMs?: number } =>
  o.persistentCacheTimeoutMs === undefined ? {} : { timeoutMs: o.persistentCacheTimeoutMs };

export function resolveScannerDeps(partial: Partial<ScannerDeps> = {}): ScannerDeps {
  return {
    fetchNpmMetadata: (n, s) => fetchNpmMetadataDetailed(n, s),
    fetchNpmLatest: (n, s) => fetchNpmLatestDetailed(n, s),
    fetchDownloads: (names, s) => fetchNpmDownloadsBulkDetailed(names, s),
    fetchGitHub: (urls, token, s) => fetchGitHubReposDetailed(urls, token, s),
    fetchOsv: (records, s) => fetchOSVVulnerabilitiesBatchDetailed(records, s),
    classify: defaultClassify,
    prescribe: defaultPrescribe,
    scheduler: realScheduler,
    cache: defaultCache,
    ...partial,
  };
}

interface ReadyRecord {
  dependency: Dependency;
  warnings: ScanWarning[];
  npm: NpmSignals;
}

interface Assembled {
  dependency: Dependency;
  signals: PackageSignals;
  warnings: ScanWarning[];
  sourceComplete: boolean;
  cached: boolean;
}

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const unique = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

function outcomeError<T>(message: string): SourceOutcome<T> {
  return { status: 'error', message, retryable: true };
}

export async function* scanLoadedRepository(
  repository: LoadedRepository,
  scannerOptions: ScanOptions = {},
  scannerDeps?: ScannerDeps
): AsyncGenerator<ScanEvent, ScanSummary, undefined> {
  const options = scannerOptions;
  const deps = scannerDeps ?? resolveScannerDeps(options.deps);
  const npmConcurrency = options.npmConcurrency ?? DEFAULT_NPM_CONCURRENCY;
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const githubBatchSize = options.githubBatchSize ?? DEFAULT_GITHUB_BATCH_SIZE;
  const maxBatches = options.maxBatchesInFlight ?? DEFAULT_MAX_BATCHES_IN_FLIGHT;
  const flushMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
  const finalize = createLimiter(options.finalizeConcurrency ?? DEFAULT_FINALIZE_CONCURRENCY);

  // One evaluation time for the whole scan.
  const nowOption = options.now;
  const now = new Date(
    (typeof nowOption === 'function' ? nowOption() : nowOption ?? new Date()).getTime()
  );

  const manifest = parsePackageManifest(repository.files.get('package.json') ?? '');
  const repoWarnings: ScanWarning[] = [...repository.warnings, ...manifest.warnings];
  if (manifest.hasWorkspaces || repository.files.has('pnpm-workspace.yaml')) {
    repoWarnings.push(
      createScanWarning(
        'workspace-deferred',
        'Workspaces detected; only the root package.json is scanned',
        'manifest'
      )
    );
  }
  const selection = selectLockfile(
    [...repository.files.entries()].map(([name, content]) => ({ name, content }))
  );
  for (const w of selection.warnings) repoWarnings.push(createScanWarning(w.code, w.message, w.source));

  const total = manifest.dependencies.length + manifest.issues.length;
  const ctl = new AbortController();
  const signal = ctl.signal;
  const onCallerAbort = (): void => ctl.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) ctl.abort(options.signal.reason);
    else options.signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const stopped = (): boolean => signal.aborted;

  const queue = new AsyncQueue<ScanEvent>();
  const accounted = new AccountingSet();
  let summaryState = emptySummaryState();
  signal.addEventListener('abort', () => queue.close(true), { once: true });

  const emit = (key: string, event: ScanEvent): void => {
    if (stopped()) return;
    if (!accounted.claim(key)) throw new Error(`Internal invariant: duplicate terminal event for ${key}`);
    summaryState = reduceSummary(summaryState, event);
    queue.push(event);
  };
  const emitError = (
    dep: PartialDependencyIdentity,
    stage: ScanErrorEvent['stage'],
    code: string,
    message: string,
    retryable: boolean
  ): void => {
    emit(
      `${dep.kind ?? 'prod'}\0${dep.name}`,
      createDependencyErrorEvent(dep, stage, code as never, message, retryable)
    );
  };

  // Optional persistent layer for aggregate signals (guarded: bounded time, trips on first failure).
  const signalCache = options.persistentCache
    ? createPackageSignalsCache(createGuardedPersistentCache(options.persistentCache, timeoutOption(options)))
    : null;
  const reportedCacheCodes = new Set<string>();
  const freshCacheWarnings = (ws: ReadonlyArray<{ code: string; message: string; source: string }>): ScanWarning[] => {
    const out: ScanWarning[] = [];
    for (const w of ws) {
      if (reportedCacheCodes.has(w.code)) continue;
      reportedCacheCodes.add(w.code);
      out.push(createScanWarning(w.code as ScanWarning['code'], w.message, 'cache'));
    }
    return out;
  };
  // Shared prescriber collaborators, one per scan.
  let prescribeDeps: PrescribeDeps | null = null;
  const getPrescribeDeps = (): PrescribeDeps => {
    prescribeDeps ??= {
      index: deps.e18eIndex ?? loadE18eIndex(),
      fetcher:
        deps.candidateFetcher ??
        createNpmCandidateFetcher(options.githubToken ? { githubToken: options.githubToken } : {}),
    };
    return prescribeDeps;
  };

  // ---- task tracking ----
  const tasks = new Set<Promise<void>>();
  const fail = (error: unknown): void => {
    queue.fail(error);
    ctl.abort(error);
  };
  const track = (p: Promise<void>): void => {
    const t: Promise<void> = p.catch(fail).finally(() => tasks.delete(t));
    tasks.add(t);
  };
  const drain = async (): Promise<void> => {
    while (tasks.size > 0) await Promise.all([...tasks]);
  };

  // ---- finalization ----
  const finalizeRecord = async (a: Assembled): Promise<void> => {
    if (stopped()) return;
    const { dependency } = a;
    if (a.sourceComplete && !a.cached) deps.cache.set(`${dependency.name}@${dependency.resolvedVersion}`, a.signals, now);
    const warnings = [...a.warnings];
    if (signalCache && a.sourceComplete && !a.cached) {
      try {
        const ws = await signalCache.set(packageSignalsCacheKey(dependency.name, dependency.resolvedVersion), a.signals, { now, signal });
        warnings.push(...freshCacheWarnings(ws));
      } catch {
        if (stopped()) return;
      }
      if (stopped()) return;
    }
    const verdict = deps.classify(a.signals, now);
    let prescriptions: PrescriptionResult;
    try {
      prescriptions = await deps.prescribe(a.signals, now, getPrescribeDeps());
    } catch (e) {
      prescriptions = {
        packageName: dependency.name,
        state: verdict.state,
        prescriptions: [],
        rejected: [],
        complete: false,
      };
      warnings.push(
        createScanWarning('prescription-failed', `Prescription failed: ${errMessage(e)}`, 'prescription')
      );
    }
    if (stopped()) return;
    emit(`${dependency.kind}\0${dependency.name}`, {
      type: 'result',
      dependency,
      signals: a.signals,
      verdict,
      prescriptions,
      warnings,
      complete: a.sourceComplete && prescriptions.complete,
    });
  };
  const submitFinalize = (a: Assembled): void => track(finalize(() => finalizeRecord(a)));

  // ---- microbatch source coordination ----
  const callSafe = async <T>(fn: () => Promise<Map<string, SourceOutcome<T>>>): Promise<Map<string, SourceOutcome<T>> | string> => {
    try {
      return await fn();
    } catch (e) {
      return errMessage(e);
    }
  };
  const pick = <T>(m: Map<string, SourceOutcome<T>> | string, key: string): SourceOutcome<T> =>
    typeof m === 'string'
      ? outcomeError(m)
      : m.get(key) ?? outcomeError('source returned no outcome for this package');

  const runBatch = async (records: ReadyRecord[]): Promise<void> => {
    const names = unique(records.map((r) => r.dependency.name));
    const urls = unique(records.flatMap((r) => (r.npm.repoUrl ? [r.npm.repoUrl] : [])));
    const osvRecords = unique(records.map((r) => `${r.dependency.name}@${r.dependency.resolvedVersion}`)).map(
      (k) => {
        const r = records.find((x) => `${x.dependency.name}@${x.dependency.resolvedVersion}` === k) as ReadyRecord;
        return { name: r.dependency.name, version: r.dependency.resolvedVersion };
      }
    );
    const ghGroups: string[][] = [];
    for (let i = 0; i < urls.length; i += githubBatchSize) ghGroups.push(urls.slice(i, i + githubBatchSize));

    const [downloads, github, osv] = await Promise.all([
      callSafe(() => deps.fetchDownloads(names, signal)),
      Promise.all(ghGroups.map((g) => callSafe(() => deps.fetchGitHub(g, options.githubToken, signal)))),
      callSafe(() => deps.fetchOsv(osvRecords, signal)),
    ]);
    if (stopped()) return;
    const ghFor = (url: string): SourceOutcome<GitHubRepoData> => {
      const group = github[Math.floor(urls.indexOf(url) / githubBatchSize)] as Map<string, SourceOutcome<GitHubRepoData>> | string;
      return pick(group, url);
    };

    for (const r of records) {
      const { dependency: d } = r;
      const warnings = [...r.warnings];
      let complete = true;

      const dl = pick(downloads, d.name);
      let weeklyDownloads: number | null = null;
      if (dl.status === 'ok') weeklyDownloads = dl.value;
      else {
        complete = false;
        warnings.push(
          createScanWarning(
            'downloads-unavailable',
            `Weekly downloads unavailable for ${d.name}${'message' in dl ? `: ${dl.message}` : ''}`,
            'downloads'
          )
        );
      }

      let repoStatus: PackageSignals['repoStatus'] = 'unknown';
      let lastCommitAt: Date | null = null;
      if (r.npm.repoUrl) {
        const gh = parseGitHubOutcome(ghFor(r.npm.repoUrl));
        repoStatus = gh.repoStatus;
        lastCommitAt = gh.lastCommitAt;
        if (!gh.complete) {
          complete = false;
          warnings.push(
            createScanWarning(
              gh.warning ?? 'github-unavailable',
              `GitHub lifecycle data unavailable for ${d.name}`,
              'github'
            )
          );
        }
      }

      const ov = pick(osv, `${d.name}@${d.resolvedVersion}`);
      let vulns: PackageSignals['vulns'] = [];
      if (ov.status === 'ok') vulns = parseOSVVulnerabilities(ov.value, d.name, d.resolvedVersion).vulns;
      else {
        complete = false;
        warnings.push(
          createScanWarning('osv-unavailable', `Vulnerability data unavailable for ${d.name}@${d.resolvedVersion}`, 'osv')
        );
      }

      const signals: PackageSignals = {
        name: d.name,
        resolvedVersion: d.resolvedVersion,
        deprecatedMessage: r.npm.deprecatedMessage,
        lastPublishAt: r.npm.lastPublishAt,
        repoUrl: r.npm.repoUrl,
        repoStatus,
        lastCommitAt,
        weeklyDownloads,
        vulns,
        e18e: lookupE18e(deps.e18eIndex ?? loadE18eIndex(), d.name),
        fetchedAt: now,
      };
      submitFinalize({ dependency: d, signals, warnings, sourceComplete: complete, cached: false });
    }
  };

  // Batch state
  let open: ReadyRecord[] = [];
  let timer: unknown = null;
  const queuedBatches: ReadyRecord[][] = [];
  let batchesInFlight = 0;
  let waiters: Array<() => void> = [];
  const wake = (): void => {
    const w = waiters;
    waiters = [];
    for (const f of w) f();
  };
  signal.addEventListener('abort', wake, { once: true });
  const pump = (): void => {
    while (!stopped() && batchesInFlight < maxBatches && queuedBatches.length > 0) {
      const batch = queuedBatches.shift() as ReadyRecord[];
      batchesInFlight++;
      track(
        runBatch(batch).finally(() => {
          batchesInFlight--;
          pump();
          wake();
        })
      );
    }
    if (queuedBatches.length === 0) wake();
  };
  const flush = (): void => {
    if (timer !== null) {
      deps.scheduler.clearTimeout(timer);
      timer = null;
    }
    if (open.length === 0 || stopped()) return;
    queuedBatches.push(open);
    open = [];
    pump();
  };
  const addReady = async (r: ReadyRecord): Promise<void> => {
    if (stopped()) return;
    open.push(r);
    if (open.length >= batchSize) flush();
    else if (open.length === 1) {
      // Non-resetting deadline: armed by the first arrival only.
      timer = deps.scheduler.setTimeout(() => {
        timer = null;
        flush();
      }, flushMs);
    }
    while (queuedBatches.length > 0 && !stopped()) await new Promise<void>((res) => waiters.push(res));
  };

  // ---- npm lane ----
  let resolver: DirectLockfileResolver | null = null;
  let resolverFailure: string | null = null;
  try {
    resolver = createLockfileResolver(selection.selected);
  } catch (e) {
    resolverFailure = errMessage(e);
  }

  const processDependency = async (input: (typeof manifest.dependencies)[number]): Promise<void> => {
    if (stopped()) return;
    const base = { name: input.name, range: input.range, kind: input.kind };
    // Classify the declared spec first: a local path, git URL or alias is unsupported
    // regardless of what the lockfile holds, and must not be blamed on the lockfile.
    const declared = classifyDependencySpec(input.range);
    if (declared.kind === 'unsupported') {
      emitError(
        base,
        'version-resolution',
        declared.code,
        `Unsupported dependency spec "${input.range}" (${declared.reason}).`,
        false
      );
      return;
    }
    const lock = resolver
      ? resolver.resolve(base)
      : ({ status: 'error', code: 'malformed-lockfile', message: resolverFailure ?? 'Lockfile unreadable' } as const);
    if (lock.status === 'error') {
      emitError(base, 'lockfile', lock.code, lock.message, false);
      return;
    }
    let lockVersion: string | null = null;
    if (lock.status === 'resolved' && semver.valid(lock.version) === lock.version) lockVersion = lock.version;

    if (lockVersion === null) {
      const spec = classifyDependencySpec(input.range);
      if (spec.kind !== 'semver') {
        emitError(
          base,
          'version-resolution',
          spec.code,
          spec.kind === 'unsupported'
            ? `Unsupported dependency spec "${input.range}" (${spec.reason}).`
            : `Invalid version range "${input.range}".`,
          false
        );
        return;
      }
    }

    const cacheKey = (v: string): string => `${input.name}@${v}`;
    const cacheWarnings: ScanWarning[] = [];
    const tryCache = async (v: string): Promise<boolean> => {
      let hit = deps.cache.get(cacheKey(v), now);
      if (!hit && signalCache) {
        const lookup = await signalCache.get(packageSignalsCacheKey(input.name, v), { now, signal });
        cacheWarnings.push(...freshCacheWarnings(lookup.warnings));
        if (lookup.hit) hit = lookup.value;
      }
      if (!hit || stopped()) return false;
      const dependency: Dependency = { ...base, resolvedVersion: v };
      submitFinalize({ dependency, signals: hit, warnings: [...input.warnings, ...cacheWarnings], sourceComplete: true, cached: true });
      return true;
    };
    if (lockVersion !== null && (await tryCache(lockVersion))) return;

    const stage = lockVersion === null ? 'version-resolution' : 'npm';
    const npmFailure = (status: 'not-found' | 'unsupported' | 'error', message: string, retryable: boolean, v?: string): void => {
      const code =
        status === 'not-found' ? 'npm-package-not-found' : status === 'unsupported' ? 'npm-malformed-response' : 'npm-unavailable';
      emitError(v ? { ...base, resolvedVersion: v } : base, stage, code, message, retryable);
    };

    const metaPromise = deps.fetchNpmMetadata(input.name, signal);
    let latestPromise: Promise<SourceOutcome<NpmLatestMetadata>> | null = null;
    if (lockVersion !== null) latestPromise = deps.fetchNpmLatest(input.name, signal);
    const meta = await metaPromise;
    if (stopped()) return;
    if (meta.status !== 'ok') {
      npmFailure(meta.status, meta.message, meta.status === 'error' ? meta.retryable : false);
      return;
    }
    let version = lockVersion;
    if (version === null) {
      const res = resolvePublishedVersion(input.range, Object.keys(meta.value.versions ?? {}));
      if (res.status === 'error') {
        emitError(base, 'version-resolution', res.code, res.message, false);
        return;
      }
      version = res.version;
      if (await tryCache(version)) return;
      latestPromise = deps.fetchNpmLatest(input.name, signal);
    }
    const latest = await (latestPromise as Promise<SourceOutcome<NpmLatestMetadata>>);
    if (stopped()) return;
    if (latest.status !== 'ok') {
      npmFailure(latest.status, latest.message, latest.status === 'error' ? latest.retryable : false, version);
      return;
    }
    await addReady({
      dependency: { ...base, resolvedVersion: version },
      warnings: [...input.warnings, ...cacheWarnings],
      npm: combineNpmSignals(meta.value, latest.value, version),
    });
  };

  const background = (async (): Promise<void> => {
    for (const issue of manifest.issues) {
      emitError(issue.dependency, 'manifest', issue.code, issue.message, false);
    }
    await runPool(manifest.dependencies, npmConcurrency, stopped, async (dep) => {
      try {
        await processDependency(dep);
      } catch (e) {
        if (stopped()) return;
        emitError(
          { name: dep.name, range: dep.range, kind: dep.kind },
          'npm',
          'npm-unavailable',
          sanitizeScanMessage(errMessage(e)),
          true
        );
      }
    });
    flush();
    await drain();
    if (!stopped()) {
      if (accounted.size !== total) {
        throw new Error(`Internal invariant: accounted ${accounted.size} of ${total} dependencies`);
      }
      queue.close();
    }
  })().catch(fail);

  try {
    for (;;) {
      const r = await queue.next();
      if (r.done) break;
      if (stopped()) break;
      yield r.value;
    }
  } finally {
    ctl.abort();
    if (timer !== null) deps.scheduler.clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCallerAbort);
    void background;
  }
  const summary = buildSummary({
    input: repository.identity,
    evaluationTime: now,
    totalDependencies: total,
    state: summaryState,
    warnings: repoWarnings,
  });
  return accounted.size === total ? summary : { ...summary, complete: false };
}
