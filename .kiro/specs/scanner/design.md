# Design Document: Scanner

## Overview

The public API returns an `AsyncGenerator`-compatible cancellable iterator:

```ts
scanRepository(input, options): AsyncGenerator<ScanEvent, ScanSummary>
```

The generator loads only the root project, collects direct production and development dependencies, resolves exact versions, acquires signals in progressive microbatches, classifies and prescribes with one evaluation time, and yields each dependency in completion order. A dependency always ends in one `result` or one `error`, unless the caller cancels the scan.

The central design tension is latency versus batching. Waiting for all npm requests would maximize downstream batch size but violate the product requirement to stream without waiting for the slowest package. Sending every ready package immediately would repeat the existing singleton-batch problem. The coordinator therefore waits at most 25 milliseconds for a microbatch and flushes immediately at 50 records. This bounded delay allows one downloads bulk request, one OSV querybatch operation, and GitHub groups of at most 50 while letting later npm records proceed independently.

### External documentation

- The official [npm `node-semver` README](https://github.com/npm/node-semver/blob/main/README.md) defines `validRange`, `satisfies`, `compare`, and `minSatisfying`. The scanner filters the actual version keys returned by npm with `satisfies`, then orders those concrete keys with `compare`. It deliberately does not use `minVersion`, because that operation can describe the lowest theoretical version allowed by a range rather than a version npm actually published.
- The official [GitHub REST repository documentation](https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28) describes `GET /repos/{owner}/{repo}` and its repository visibility fields. The remote loader requires an explicit public result before any content or cache access.
- The official [GitHub REST repository contents documentation](https://docs.github.com/en/rest/repos/contents?apiVersion=2022-11-28) defines `GET /repos/{owner}/{repo}/contents/{path}`, recommends GitHub JSON media for ordinary content, and documents raw media for files between 1 and 100 MiB. The remote loader uses Base64 JSON for files up to 1 MiB and raw media for lockfiles between 1 and the scanner's stricter 10 MiB safety cap.

External documentation was paraphrased for licensing compliance.

## Goals

- Provide one source-neutral scanner engine for local and public GitHub inputs.
- Resolve each direct dependency to the exact selected lock entry or the lowest actual published satisfying version.
- Batch downloads, GitHub, and OSV across packages without global head-of-line blocking.
- Preserve visible provenance when a source fails.
- Emit exactly one terminal event per direct dependency.
- Keep core independent of Prisma while satisfying memory-first, PostgreSQL-second caching in web production.
- Support cancellation from an AbortSignal and async-iterator early return.
- Make every transport-facing value JSON-safe without changing canonical in-memory Date types.

## Non-goals

- Workspace package expansion.
- Optional or peer dependency scanning.
- Yarn Berry resolution.
- A Next.js route, SSE transport, result page, badge route, or MCP tool.
- Executing repository code, installing dependencies, or running tests.
- Private GitHub repository product behavior. A token is accepted so public API rate limits can be raised and the source remains reusable, but the web product remains public-repository only.
- Replacing the existing classifier or prescriber algorithms.

## Architecture

```mermaid
flowchart LR
    API[scanRepository] --> NORM[normalizeScanInput]
    NORM --> LOCAL[local-loader]
    NORM --> REMOTE[github/contents-fetcher]
    LOCAL --> LOADED[LoadedRepository]
    REMOTE --> LOADED
    LOADED --> ENGINE[scanLoadedRepository]

    ENGINE --> MANIFEST[parsePackageManifest]
    MANIFEST --> LOCK[select + parse lockfile]
    LOCK --> VERSION[version resolver]

    VERSION --> NPM[npm lane, max 8 records]
    NPM --> COORD[progressive microbatch coordinator]
    CACHE[(layered aggregate cache)] --> COORD

    COORD --> DL[downloads bulk]
    COORD --> GH[GitHub GraphQL, <=50]
    COORD --> OSV[OSV querybatch]
    DL --> ASSEMBLE[signal assembler]
    GH --> ASSEMBLE
    OSV --> ASSEMBLE
    ASSEMBLE --> FINAL[bounded classify + prescribe]
    FINAL --> QUEUE[completion queue]
    QUEUE --> API

    PRISMA[(apps/web Prisma adapter)] -. PersistentCache .-> CACHE
```

### Pipeline sequence

```mermaid
sequenceDiagram
    participant C as Consumer
    participant S as scanRepository
    participant L as Loader
    participant E as scanLoadedRepository
    participant N as npm lane (8)
    participant M as Microbatch coordinator
    participant B as Downloads/GitHub/OSV
    participant F as Finalizer

    C->>S: iterate(input, options)
    S->>L: load recognized root files
    L-->>S: LoadedRepository
    S->>E: files + injected dependencies
    E->>E: parse manifest, select lockfile
    loop each valid direct dependency
        E->>N: resolve/fetch npm record
        N-->>M: ready exact-version record
        Note over M: flush at 50 or 25 ms
        M->>B: true grouped source calls
        B-->>M: per-package SourceOutcomes
        M->>F: finalize each package independently
        F-->>S: one terminal event
        S-->>C: yield in completion order
    end
    S-->>C: return ScanSummary
```

## Data Models

Canonical core and wire types live in `packages/core/src/types.ts` so web and MCP consumers do not create competing shapes. `packages/core/src/scanner/wire.ts` contains only the strict serializer/parser implementation.

```ts
export type ScanInput =
  | { type: 'local'; path: string }
  | { type: 'github'; repo: string };

export interface ScanWarning {
  code:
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
  message: string;
  source?: 'manifest' | 'lockfile' | 'downloads' | 'github' | 'osv' | 'prescription' | 'cache';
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
  code: string;
  message: string;
  retryable: boolean;
}

export type ScanEvent = ScanResultEvent | ScanErrorEvent;

export interface ScanSummary {
  input: { type: 'local'; root: string } | { type: 'github'; owner: string; repo: string };
  evaluationTime: Date;
  totalDependencies: number;
  resultCount: number;
  errorCount: number;
  stateCounts: Record<LifecycleState, number>;
  warnings: ScanWarning[];
  complete: boolean;
}
```

`code` remains a string in the public error event so a future source can add a precise code without breaking the event union. Internal constructors use constants and typed code unions for the known cases. `message` is safe for users: it names the package and operation but excludes tokens, response bodies that may contain secrets, and stack traces.

### Loaded repository

```ts
export type RecognizedRepositoryFile =
  | 'package.json'
  | 'pnpm-lock.yaml'
  | 'package-lock.json'
  | 'yarn.lock'
  | 'pnpm-workspace.yaml';

export interface LoadedRepository {
  identity: ScanSummary['input'];
  files: ReadonlyMap<RecognizedRepositoryFile, string>;
  warnings: readonly ScanWarning[];
}
```

Only loaders know whether bytes came from disk or GitHub. Everything after loading consumes this structure.

## Components and Interfaces

### Public APIs

### `packages/core/src/scanner/index.ts`

```ts
export interface ScanOptions {
  githubToken?: string;
  signal?: AbortSignal;
  cache?: LayeredCacheDependencies;
  flushIntervalMs?: number;       // default 25
  npmConcurrency?: number;       // default/max 8
  finalizeConcurrency?: number;  // default 8
  maxBatchesInFlight?: number;    // default 2
  now?: () => Date;               // default () => new Date(), called once
}

export function scanRepository(
  input: ScanInput,
  options?: ScanOptions
): AsyncGenerator<ScanEvent, ScanSummary>;

export function parsePackageManifest(
  content: string
): ParsedPackageManifest;

export function scanLoadedRepository(
  repository: LoadedRepository,
  dependencies: ScanDependencies,
  options?: ScanEngineOptions
): AsyncGenerator<ScanEvent, ScanSummary>;
```

`scanRepository` is the convenience composition root. It normalizes input, creates one internal AbortController, selects a loader, builds default source and prescriber dependencies, and delegates to `scanLoadedRepository`. Core does not read environment variables.

`scanLoadedRepository` is the test and reuse boundary. Its `ScanDependencies` contains source adapters, cache, scheduler, classifier, prescriber, e18e index, candidate fetcher, and a one-shot clock. Tests can complete an end-to-end scan with no filesystem, environment, database, or network.

### Manifest parse result

```ts
export interface ManifestDependencyInput {
  name: string;
  range: string;
  kind: 'prod' | 'dev';
  warnings: ScanWarning[];
}

export interface ManifestDependencyIssue {
  dependency: PartialDependencyIdentity;
  code: 'invalid-package-name' | 'invalid-dependency-value';
  message: string;
}

export interface ParsedPackageManifest {
  dependencies: ManifestDependencyInput[];
  issues: ManifestDependencyIssue[];
  warnings: ScanWarning[];
  hasWorkspaces: boolean;
  ignoredOptionalCount: number;
  ignoredPeerCount: number;
}
```

A manifest dependency name is validated by a scanner-specific `isScannableNpmName`: total length 1–214; either one unscoped segment or exactly `@scope/name`; each segment starts with an ASCII alphanumeric character and otherwise contains only ASCII alphanumerics, `.`, `_`, `~`, or `-`; no percent escapes, backslashes, extra slashes, controls, `.` or `..` segments. Uppercase is accepted for legacy npm package names even though new npm names are lowercase. This grammar is shared by manifest parsing and property generators.

Missing content, malformed JSON, or invalid section structure throws `ScanManifestError`. A local filesystem failure while reading `package.json` is translated by the loader to `ScanManifestError` with code `manifest-unreadable`; lockfile read failures remain loading/lockfile errors. An invalid value for one dependency is not allowed to erase valid siblings; it becomes a manifest-stage dependency event. Package names are sorted by UTF-16 code-unit comparison with `<` and `>`, never locale-sensitive comparison. Production entries are indexed first, then development-only entries are added. This makes production win deterministic across object insertion orders.

## Repository loading

### Input normalization

`normalizeScanInput` never infers local versus GitHub from an ambiguous string. The discriminant chooses the parser.

A GitHub shorthand must have exactly two slash-separated segments. A full URL must use `https:`, hostname `github.com`, no username/password, no query or fragment, and exactly two path segments after trimming one trailing slash. One `.git` suffix is removed from the repository segment. Owner grammar is `[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})`; repository grammar is `[A-Za-z0-9._-]{1,100}` and rejects `.` and `..`. These bounds prevent path construction and GraphQL interpolation from accepting arbitrary text. Source adapters still use variables or URL encoding rather than string interpolation for untrusted values.

### Local loader

`packages/core/src/scanner/local-loader.ts` uses injected filesystem operations in tests and Node filesystem promises by default:

1. Reject pre-aborted work.
2. Resolve the supplied path without using it as a shell argument.
3. Call `lstat` on the supplied path. Reject a symlink, missing path, or non-directory.
4. For each recognized root filename, build the path with `resolve(root, filename)` and verify it remains under `root + sep`.
5. `lstat` each present file. Reject symlinks and non-regular files.
6. Reject `package.json` and `pnpm-workspace.yaml` above 1 MiB and lockfiles above 10 MiB before reading.
7. Read UTF-8 without recursion.

The loader never calls a shell, package manager, module loader, or repository script. A root symlink is rejected even if its target is a directory, because authorization applies to the path the caller supplied.

### Remote loader

New files under `packages/core/src/sources/github/` keep all external access in the source layer:

- `contents-fetcher.ts`: request, retry, cancellation, and cache behavior.
- `contents-parser.ts`: validates directory entries and file payloads and decodes Base64.
- `contents-parser.test.ts`: fixture-driven pure parser tests.

Before any Contents request or cache read, the loader requests `GET /repos/{owner}/{repo}` and requires the response to state `private: false`. A private repository is rejected as `private-repository-not-supported`; no content is read or cached. This check runs on every remote scan rather than using a token-independent visibility cache, so a repository changed from public to private cannot be served from stale content cache.

The root Contents request then omits `{path}` and uses `Accept: application/vnd.github+json`. The loader validates an array response, selects only recognized names, and rejects a recognized entry with `type` other than `file`. It requests each recognized file separately using encoded path segments.

For `package.json`, `pnpm-workspace.yaml`, and lockfiles no larger than 1 MiB, the loader uses GitHub JSON media. A file must report `type: "file"`, `encoding: "base64"`, valid canonical Base64, and a decoded byte length that agrees with the response size. UTF-8 decoding is fatal.

For a lockfile whose listing size is greater than 1 MiB and no greater than 10 MiB, the loader requests `Accept: application/vnd.github.raw+json`, validates the raw byte length against the listing and configured limit, then decodes UTF-8 fatally. Manifests remain capped at 1 MiB. Files above their limits are rejected before the content request.

GitHub may return symlink targets as file-like content in some cases, so the parser checks both listing and file-response type and rejects any symlink/submodule evidence. It never follows `download_url`.

Error classes distinguish:

```ts
type GitHubContentsErrorCode =
  | 'private-repository-not-supported'
  | 'repository-not-found'
  | 'github-forbidden'
  | 'github-rate-limited'
  | 'github-unavailable'
  | 'github-malformed-response'
  | 'github-file-too-large'
  | 'github-unsafe-entry';
```

A 404 for the repository metadata request is authoritative repository absence. A response with `private: true` is rejected before any Contents request or content-cache read. A 404 for a file named in the same root listing is a repository-loading consistency failure, not an empty file. A 403 with `x-ratelimit-remaining: 0` is rate limiting and carries parsed reset time when present. Other 403 responses remain forbidden. Only statuses configured by the retry policy, timeouts, and transport failures retry.

## Lockfile design

The current `Map<string, string>` contract loses the declared selector and can pick a nested duplicate. It is replaced internally by a selector-aware result while compatibility exports may remain as wrappers for existing callers.

```ts
export type SelectedLockfile =
  | { type: 'pnpm'; name: 'pnpm-lock.yaml'; content: string }
  | { type: 'npm'; name: 'package-lock.json'; content: string }
  | { type: 'yarn-classic'; name: 'yarn.lock'; content: string }
  | { type: 'yarn-berry'; name: 'yarn.lock'; content: string }
  | { type: 'none' };

export type LockResolution =
  | { status: 'resolved'; version: string }
  | { status: 'absent' }
  | { status: 'error'; code: string; message: string };

export interface DirectLockfileResolver {
  resolve(dependency: Pick<Dependency, 'name' | 'range' | 'kind'>): LockResolution;
}
```

### Selection

`selectLockfile(files)` checks names, not map iteration order. Its precedence constant is:

```ts
['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock'] as const
```

If more than one is present, it returns one repository warning listing the selected file first and ignored files in precedence order.

### pnpm

The required format is a modern lockfile with `importers["."]`. For each of `dependencies` and `devDependencies`, a direct entry may be a string or an object containing `specifier` and `version`. The resolver:

1. Chooses the section matching the dependency kind, while the manifest's production-wins rule has already removed ambiguity.
2. Requires the stored `specifier` to equal the manifest range when the field exists.
3. Extracts the direct entry's `version`.
4. Removes pnpm peer-context suffixes such as `(peer@version)` only after identifying the direct entry.
5. Validates the remaining value as a concrete SemVer.

The resolver does not consult the `packages` or `snapshots` maps to guess a direct version. This prevents a later duplicate snapshot from overwriting the root selection. Legacy lockfiles that do not contain a root importer retain fixture-tested compatibility only where the direct top-level dependency map includes the selector unambiguously; otherwise they return a structured unsupported/malformed result.

### npm package-lock v3

The resolver validates `lockfileVersion` and `packages`. It reads the root package record at `packages[""]`, confirms the dependency is declared in the expected root section, then reads exactly `packages["node_modules/<encoded path>"]`. Scoped names map to `node_modules/@scope/name`. It never traverses nested keys such as `node_modules/a/node_modules/name` and never resolves from the legacy top-level `dependencies` tree when v3 `packages` data exists.

The concrete version must be valid and satisfy the manifest range. A mismatch is `lockfile-range-mismatch`, not a fallback, because the lockfile contradicts the manifest.

### Yarn Classic and Berry

The Classic parser recognizes entries whose descriptor list contains the exact `<name>@<declaredRange>` selector. It handles quoted and comma-grouped descriptors without reducing them to a package-name map. The matching entry's `version` must be concrete and satisfying.

A root `__metadata:` key or another unambiguous Berry marker returns `yarn-berry`. Version 1 then emits `unsupported-yarn-berry` for every otherwise valid direct dependency. This is safer than interpreting Berry syntax as Classic and selecting a wrong version.

### Parse failure accounting

A selected lockfile is repository-wide input, but direct dependencies are the unit promised by the stream. Therefore a malformed/unsupported selected lockfile produces one lockfile-stage error event for every otherwise valid dependency. Manifest-stage issues still keep their own event. No source call begins in this case.

## Version resolution

### Specification classification

`classifyDependencySpec(range)` runs before `semver.validRange` and returns:

```ts
type DependencySpec =
  | { type: 'semver-range'; range: string }
  | { type: 'unsupported'; code: string; protocol?: string }
  | { type: 'invalid' };
```

The unsupported branch detects dist-tags (plain identifiers such as `latest`, `next`, and `beta`), npm aliases (`npm:`), Git/GitHub specifications, HTTP(S), `file:`, `link:`, `workspace:`, and unknown explicit protocols. A bare string that is neither one of these nor a valid range is invalid. No unsupported or invalid value enters npm latest, downloads, GitHub, OSV, classifier, or prescriber calls.

### Lowest actual published satisfying version

Every valid dependency eventually needs npm abbreviated metadata for lifecycle signals unless a complete aggregate cache entry is already available. The npm lane performs at most eight package records concurrently.

For a lock-resolved exact version, the lane checks `package-signals-v1` before making any npm request. For a lockfile miss, it fetches abbreviated metadata first, chooses the concrete version from that response, then checks the aggregate cache before requesting npm latest or any downstream source. On a cache miss, it requests npm latest and reuses the metadata already in hand. This means a fallback dependency cannot skip the metadata call needed to construct its cache key, but it can skip every later source call.

For a lockfile miss:

```ts
const candidates = Object.keys(metadata.versions)
  .filter((version) => semver.valid(version) !== null)
  .filter((version) => semver.satisfies(version, declaredRange))
  .sort(semver.compare);
const resolvedVersion = candidates[0];
```

Default prerelease behavior is retained. An exact manifest declaration without a lock entry follows the same metadata check, proving that the version was actually published. No candidate gives `no-published-version-satisfies-range`.

During implementation, `npm view semver version` is run immediately before changing `packages/core/package.json`, and the returned version is pinned exactly. The scanner imports only the official package's range and comparison functions; it does not extend the prescriber's strict utility into a second range parser.

## Source outcomes and prerequisites

The existing aggregate helper hides operational failures as null or empty values and invokes batch-shaped APIs with singleton arrays. The scanner does not use it. The underlying adapters gain detailed variants that preserve provenance:

```ts
export type SourceOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'not-found'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string; retryable: boolean };
```

The existing convenience APIs may call the detailed APIs for compatibility, but only detailed APIs are injected into the scanner.

### npm

npm metadata is required to produce `deprecatedMessage` and `lastPublishAt`; npm latest is required to obtain the repository URL. An authoritative package 404 is terminal. A metadata/latest operational failure after retries is terminal at `version-resolution` when fallback was being resolved and at `npm` when the lockfile already supplied an exact version. npm operations accept AbortSignal and use the corrected retry utility.

### Downloads

`fetchNpmDownloadsBulkDetailed(names, signal)` returns one SourceOutcome per name. The coordinator sends all eligible unscoped names in a microbatch to the existing comma-separated endpoint in one operation (subject to the source's own documented chunk cap). Scoped names use the existing supported single-name path because comma-separated scoped names are ambiguous. An operational failure maps to `weeklyDownloads: null`, `downloads-unavailable`, and `complete: false`.

An authoritative response containing zero remains `weeklyDownloads: 0` and complete.

### GitHub lifecycle source

`fetchGitHubReposDetailed(urls, token, signal)` returns one outcome per original URL. It parses only github.com repository URLs. Unsupported hosts produce `unsupported`; absent token produces an operationally unavailable outcome without making GraphQL requests; GraphQL requests use variables or validated owner/name values and contain at most 50 repositories.

The parser takes the outcome, not `GitHubRepoData | null`:

```ts
parseGitHubOutcome(outcome): GitHubSignalsWithCompleteness
```

Only `not-found` becomes `repoStatus: 'missing'`. Missing token, unsupported host, timeout, rate limit, partial GraphQL error, and transport failure become `repoStatus: 'unknown'` with an incomplete warning. A package that authoritatively has no repository URL also has `unknown`, but this is absence of an applicable GitHub target rather than an operational failure and does not by itself mark the result incomplete.

This change is a prerequisite because the current `parseGitHubRepo(null)` converts every null, including missing-token and failed-batch nulls, into `missing`, which can falsely contribute to DEAD.

### OSV

`fetchOSVVulnerabilitiesBatchDetailed(records, signal)` performs querybatch and bounded full-record hydration, then returns an outcome per `name@version`. A successful empty list is authoritative. Querybatch failure, missing response slot, malformed payload, or failed hydration needed for severity/fix data yields `error` for affected records. Scanner assembly then uses an empty vulnerability array only as a placeholder paired with `osv-unavailable` and `complete: false`; the typed outcome remains available until the warning and completeness bit are attached.

This preserves classifier availability while making clear that an empty array does not prove no vulnerabilities. Degraded results are not stored as complete aggregate-cache entries.

## Progressive microbatch coordinator

### State

The coordinator owns:

- one queue of manifest dependencies waiting for the npm lane;
- at most 8 npm package records in flight;
- one open microbatch of at most 50 ready records;
- one injected flush timer, default 25 ms;
- at most 2 flushed source batches in flight by default;
- a finalization pool, default 8;
- an async completion queue of ScanEvents;
- an `accounted` set keyed by normalized dependency identity;
- the scan Evaluation_Time and summary reducer;
- a linked internal AbortController.

### Ready record

```ts
interface NpmReadyRecord {
  dependency: Dependency;
  npmSignals: {
    deprecatedMessage: string | null;
    lastPublishAt: Date | null;
    repoUrl: string | null;
  };
  metadata: NpmPackageMetadata;
  warnings: ScanWarning[];
}
```

A complete aggregate-cache hit skips the npm lane and enters finalization directly with cached signals. A miss enters the npm lane. After the exact version and npm signals are known, the record is appended to the open microbatch. The first append starts the timer. Arrival 50 cancels the timer and flushes immediately. End-of-input flushes a non-empty batch immediately.

### Batch work

A flush snapshots and clears the open list before starting I/O. Downloads, GitHub, and OSV group operations start concurrently. The coordinator waits for the three group operations for that microbatch to settle, converts each package's outcomes independently into signals/warnings/completeness, and submits each package to the finalization pool. Later npm completions can fill another microbatch while prior source calls or prescriptions are pending, bounded by `maxBatchesInFlight`.

The 25 ms delay is a deliberate upper bound on batching latency, not a debounce that can be extended forever by new arrivals. Each open batch records its first arrival time; later arrivals do not reset the deadline. This guarantees a steady trickle still flushes.

A source batch can make members of that same batch wait for the shared response. It cannot make ready records outside that batch wait for the globally slowest npm package, and up to the bounded in-flight batch limit allows later batches to progress independently.

### Finalization

For each assembled package:

1. Build `PackageSignals` with `fetchedAt = Evaluation_Time` for newly fetched signals. Cached signals keep their original `fetchedAt`.
2. If every source was authoritative, write the aggregate cache envelope.
3. Compute `verdict = classify(signals, Evaluation_Time)`.
4. Call `prescribe(signals, Evaluation_Time, sharedPrescribeDeps)`.
5. If prescribing throws, create the specified empty incomplete PrescriptionResult and warning.
6. Set event `complete = sourceComplete && prescriptions.complete`.
7. Atomically claim the dependency key in `accounted`. A second claim is an internal invariant error and is never yielded as a duplicate.
8. Update the summary reducer, then push the result to the completion queue.

Manifest, lockfile, version, and required npm failures use the same accounting claim and queue path to create an error event. Downloads, GitHub, OSV, cache, and prescription operational failures degrade results as specified rather than replacing them with errors.

### Why prescription failures degrade

The lifecycle verdict is useful even when candidate lookups or assembly fail. Replacing it with an error would make the grave disappear and violate the product's primary detection purpose. The scanner therefore reports an empty, incomplete prescription result and a precise warning. The user can still act on the state and rerun later. This choice does not hide the failure because both the warning and `complete: false` survive wire serialization.

## Evaluation time and determinism

`options.now ?? (() => new Date())` is invoked once after the repository is loaded and before manifest dependency work begins. The resulting Date is cloned or treated as immutable and passed to every classifier and prescriber call. No scanner decision calls `Date.now()`.

Event order is intentionally nondeterministic because it reflects completion. Event content, normalized dependency identity, warnings within one event, and final summary are deterministic for equal inputs, source outcomes, scheduler events, and Evaluation_Time. Summary state counts are commutative and do not depend on emission order.

## Exactly-once event accounting

A dependency key is `${kind}\0${name}` after production/development deduplication. The manifest parser creates the canonical list before asynchronous work begins. Every item follows one state machine:

```mermaid
stateDiagram-v2
    [*] --> ManifestIssue
    [*] --> LockResolution
    ManifestIssue --> Error
    LockResolution --> Error: malformed/mismatch/unsupported
    LockResolution --> VersionResolution: absent or exact
    VersionResolution --> Error: invalid spec/npm/no match
    VersionResolution --> SignalAcquisition
    SignalAcquisition --> Error: required npm failure
    SignalAcquisition --> Finalization: complete or degraded optional sources
    Finalization --> Result: prescription success/failure
    Error --> Accounted
    Result --> Accounted
    Accounted --> [*]
```

Only the `Accounted` transition can enqueue an event. Normal completion asserts `accounted.size === totalDependencies`; otherwise the generator throws an internal invariant error rather than returning a false summary. Duplicate production/development declarations become one production item before keys are assigned.

## Summary

The summary reducer starts from all-zero lifecycle counts. It increments result/error and one lifecycle state immediately before an event is queued. It accumulates repository warnings in stable code/message order with exact duplicate suppression. `complete` is the conjunction of all result completeness values and `errorCount === 0`.

The async generator returns the summary only after all scheduled work and the completion queue are drained. A `for await` consumer normally does not receive a generator return value; callers that need it can iterate manually or a later transport can derive its own terminal frame. This spec keeps start/summary events out of `ScanEvent` so every yielded event remains a dependency terminal event.

## Cache design

### Core interfaces

```ts
export interface CacheContext {
  now: Date;
  expiresAt?: Date;
  signal?: AbortSignal;
}

export interface PersistentCache<T> {
  get(namespace: string, key: string, context: CacheContext): Promise<T | null>;
  set(namespace: string, key: string, value: T, context: CacheContext): Promise<void>;
  delete?(namespace: string, key: string, context: CacheContext): Promise<void>;
}

export interface CacheCodec<T, Stored = JsonValue> {
  encode(value: T): Stored;
  decode(value: Stored): T;
}

export class LayeredCache<T> {
  get(key: string, context: CacheContext): Promise<CacheLookup<T>>;
  set(key: string, value: T, context: CacheContext): Promise<ScanWarning[]>;
}
```

`LayeredCache` is constructed with namespace, 24-hour TTL, a memory map, optional `PersistentCache<JsonValue>`, and a codec. `get` checks memory, evicts expired memory, then reads persistent. A valid persistent hit is decoded and promoted to memory. Decode or store failures are cache misses plus structured warnings. They do not make package evidence incomplete because the scanner still obtains authoritative source data; the warning is retained in repository or dependency metadata.

Namespaces:

- `package-signals-v1` with key `encodeURIComponent(name)@version`;
- `github-contents-v1` with keys for `owner/repo/root` and `owner/repo/path`;
- `scan-summary-v1`, reserved for the web result cache without being written by this scanner spec.

### Aggregate signal envelope

```ts
interface CachedSignalRecord {
  signals: PackageSignals;
  complete: true;
}
```

The codec encodes Dates as ISO strings and validates them on decode. Only records with complete authoritative npm/downloads/GitHub/OSV acquisition are written. Prescription output is not cached here because it can involve current candidate lookups and has its own completeness semantics. A cache hit still classifies and prescribes with the current scan's Evaluation_Time.

### Prisma adapter in `apps/web`

Prisma remains a web dependency. The schema is intentionally generic:

```prisma
model CacheEntry {
  namespace String
  key       String
  value     Json
  expiresAt DateTime
  updatedAt DateTime @updatedAt

  @@id([namespace, key])
  @@index([expiresAt])
  @@map("cache_entries")
}
```

`apps/web/src/server/cache/prisma-cache.ts` implements `PersistentCache<JsonValue>` against an injected Prisma client. `get` includes `expiresAt > now`; an expired row may be deleted opportunistically. `set` uses `upsert` on the composite key. The adapter never imports into core.

`apps/web/src/server/db.ts` owns a server-only Prisma singleton. Prisma 7 uses `@prisma/adapter-pg`; the singleton constructs `PrismaPg` from `DATABASE_URL` and passes it to the generated `PrismaClient`. `apps/web/prisma.config.ts` imports `dotenv/config` because Prisma 7 no longer loads `.env` automatically, while Next.js production code still reads server environment normally. The production factory throws a configuration error when `DATABASE_URL` is absent. Local scanner and MCP composition can omit the persistent store and use memory only. No Next.js route is added in this spec.

Before editing dependencies, implementation runs:

```text
npm view semver version
npm view @types/semver version
npm view prisma dist-tags
npm view prisma@prev version
npm view @prisma/client version
npm view @prisma/adapter-pg version
npm view dotenv version
npm view typescript@5.9 version
```

The checked stable versions are pinned exactly. If `prisma@latest` is a prerelease while `@prisma/client@latest` remains stable, the implementation uses the matching stable Prisma tag/version and records that release-channel decision. Prisma CLI, client, and PostgreSQL adapter versions remain equal. Prisma 7 requires Node 20.19+ and TypeScript 5.4+, so `apps/web` declares that Node minimum and pins a checked current TypeScript 5.9 release without raising the runtime floor for core or MCP. A checked-in migration creates `cache_entries` and its expiry index.

## Cancellation and retry

### Linked scanner controller

`scanRepository` creates an internal AbortController and an underlying async generator. If `options.signal` exists, one listener forwards its reason to the internal controller. The public value is a thin object implementing the `AsyncGenerator` methods: `next()` delegates; `return()` and `throw()` abort the controller first, then delegate. This ordering lets manual iterator cancellation interrupt a loader or source currently blocking a pending `next()` instead of waiting for generator `finally` to run. The underlying generator's `finally` cancels the open microbatch timer and removes the caller listener; every cleanup path is idempotent.

Every scheduling boundary calls `throwIfAborted(signal)`. Work already running may settle, but its result is ignored after cancellation and no new event is yielded.

### Retry prerequisite

The current retry helper races a timeout promise but leaves the underlying fetch and timer alive. Its interface changes to pass an attempt signal:

```ts
export async function fetchWithRetry<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options?: RetryOptions & { signal?: AbortSignal }
): Promise<T>;
```

For each attempt:

1. Create an attempt AbortController.
2. Forward caller abort into it.
3. Start one timeout that aborts the attempt with `TimeoutError`.
4. Call `fn(attemptSignal)` and await it.
5. Clear timeout and caller listener in `finally`.
6. Before backoff, reject caller abort without retrying.
7. Implement backoff as an abort-aware delay whose timer and listener are also cleared.

Sources pass the signal to `fetch`. Local reads cannot always cancel an operating-system read once issued, so cancellation prevents the next read and ignores late completion. Fake schedulers make these branches deterministic in tests.

## Wire serialization

Canonical core types retain Date objects. The JSON-safe wire interfaces are defined once in `packages/core/src/types.ts`; `packages/core/src/scanner/wire.ts` implements serializers and parsers where:

- `evaluationTime`, `fetchedAt`, `lastPublishAt`, and `lastCommitAt` are ISO strings or null;
- event and prescription discriminants remain unchanged;
- error stages, warning codes, booleans, numbers, nulls, and arrays are copied exactly.

The serializer is structural, not `JSON.stringify` with a global replacer. The deserializer checks every required field, validates discriminants against finite sets, and uses an ISO round-trip check (`new Date(value).toISOString() === value`) before constructing Dates. Unknown fields may be ignored for forward compatibility, but missing or invalid required fields reject with `InvalidScanWireError`.

Separate functions avoid confusing event and summary payloads:

```ts
serializeScanEvent(event: ScanEvent): ScanEventWire
parseScanEventWire(value: unknown): ScanEvent
serializeScanSummary(summary: ScanSummary): ScanSummaryWire
parseScanSummaryWire(value: unknown): ScanSummary
```

## Error Handling

| Failure | Output | Retryable | Downstream work |
|---|---|---:|---|
| Missing/invalid root manifest | scan-level exception | no | none |
| Invalid dependency value/name | dependency `error`, stage `manifest` | no | none for dependency |
| Malformed selected lockfile | one dependency `error`, stage `lockfile` | no | no source work |
| Yarn Berry | dependency `error`, `unsupported-yarn-berry` | no | no source work |
| Lock version/range mismatch | dependency `error`, stage `lockfile` | no | none for dependency |
| Tag/alias/git/file/link/workspace/invalid range | dependency `error`, stage `version-resolution` | no | none for dependency |
| npm package 404 | dependency `error`, version or npm stage | no | none for dependency |
| npm operational failure | dependency `error`, version or npm stage | yes when transient | none for dependency |
| Downloads operational failure | degraded `result`, null downloads | n/a | classify/prescribe |
| GitHub unavailable/unsupported | degraded `result`, unknown repo | n/a | classify/prescribe |
| GitHub authoritative missing | normal signal `missing` | n/a | classify/prescribe |
| OSV operational/hydration failure | degraded `result`, incomplete empty placeholder | n/a | classify/prescribe |
| Prescription throws | degraded `result`, empty incomplete prescription result | n/a | result retained |
| Persistent cache failure | warning; source result retained | n/a | continue |
| Caller cancellation | abort exception/early close | no | stop scheduling and yielding |

The public stage union includes optional-source stages for future strict failures and transport diagnostics, but version 1 operational downloads/GitHub/OSV failures follow the degradation rows above.

## Correctness properties

Every property below is required. Each test uses fast-check with at least 100 runs and lives next to the code as `*.pbt.test.ts`.

### Property 1: Deterministic collection and lockfile precedence

For any valid manifest maps, file insertion order, and subset of recognized lockfiles, parsing twice yields deeply equal sorted dependency inputs and selects the same lockfile according to pnpm > npm > Yarn. The multiple-lockfile warning lists the same selected and ignored files.

**Validates:** Requirements 4.2, 4.3, 4.4, 4.7, 4.8, 4.10, 5.1, 5.2, 5.3, 5.4, 5.14, 16.5

### Property 2: Production wins duplicate declarations

For any valid package name and two string ranges, declaring the name in both production and development produces one dependency with the production range and kind, one duplicate warning, and one terminal event for that name.

**Validates:** Requirements 4.5, 10.5, 16.6

### Property 3: Selector-aware lock resolution never chooses a duplicate installation

For generated modern pnpm importers, package-lock v3 package maps, and Yarn Classic grouped selectors containing multiple versions of one package, resolving `(name, declaredRange)` returns only the direct selector's satisfying version or a structured absent/error result. Reordering unrelated and nested entries cannot change the answer.

**Validates:** Requirements 5.5, 5.6, 5.7, 5.8, 5.11, 5.14, 16.13

### Property 4: Published fallback chooses the lowest actual satisfying version

For any valid npm range and generated metadata version set, fallback returns the first actual metadata key in `filter(valid).filter(satisfies).sort(compare)`, or `no-published-version-satisfies-range` when that reference set is empty. The returned version is always a concrete metadata key, never a theoretical minimum or the range itself.

**Validates:** Requirements 6.3, 6.4, 6.5, 6.6, 6.9

### Property 5: Invalid and unsupported specifications never reach downstream sources

For generated tags, aliases, URLs, unsupported protocols, invalid ranges, and non-string manifest values, the dependency emits one manifest or version-resolution error and no downloads, GitHub, OSV, classifier, or prescriber spy is called for that dependency.

**Validates:** Requirements 4.6, 6.1, 6.2, 6.6, 16.8

### Property 6: Source concurrency and batch bounds

For any generated dependency count, arrival schedule, and configured limits no greater than production defaults, npm package-record concurrency never exceeds 8, each GitHub request contains at most 50 repositories, OSV work uses querybatch with each ready group, and every eligible unscoped name in a flushed microbatch appears in its bulk downloads operation.

**Validates:** Requirements 7.1, 7.3, 7.5, 7.6, 7.7, 7.11, 16.4

### Property 7: Slower package never prevents earlier-ready package emission

For any generated set of controlled npm/source/prescription completion times with at least two dependencies in independently progressable work, if package A becomes fully ready before package B, iterating the scanner yields A before waiting for B. The first-arrival flush deadline is never extended by later arrivals.

**Validates:** Requirements 7.2, 7.3, 7.9, 7.10, 10.6, 16.3

### Property 8: Exactly one terminal event per direct dependency

For any generated direct dependency set, duplicate prod/dev declarations, per-dependency success/failure outcome, and completion permutation, a normal completed scan emits a multiset with exactly one result or error for each canonical direct dependency and no other terminal events. Summary result plus error count equals total.

**Validates:** Requirements 10.4, 10.5, 10.9, 16.2

### Property 9: One evaluation time and classifier agreement

For any generated successful signal set and injected Evaluation_Time, the clock is captured once, every classifier and prescriber call receives that instant, and every result verdict deeply equals `classify(result.signals, Evaluation_Time)`. Event completion order does not affect the verdicts.

**Validates:** Requirements 9.1, 9.2, 9.3, 9.8, 16.7

### Property 10: Operational degradation cannot become authoritative absence

For every generated downloads operational failure, the result has `weeklyDownloads: null`, `downloads-unavailable`, and `complete: false`, distinct from authoritative zero. For every generated GitHub Source_Outcome, only `not-found` maps to `repoStatus: "missing"`; token absence, unsupported host, and operational failure map to `unknown`, a warning, and incomplete result. For every generated OSV operational failure, the result has `osv-unavailable` and `complete: false`; it is distinguishable from an authoritative successful empty vulnerability list.

**Validates:** Requirements 8.1, 8.2, 8.3, 8.5, 8.6, 8.7, 8.8, 8.9, 16.9

### Property 11: Cancellation stops new scheduling

For any generated cancellation boundary, once cancellation is observed no later loader read, npm record, microbatch source call, cache operation, classifier, prescriber, or event yield starts. Pre-aborted scans start zero operations, and consumer `return()` aborts the wrapper controller before delegating to the underlying iterator, interrupting pending work as well as triggering cleanup.

**Validates:** Requirements 2.7, 3.10, 12.2, 12.3, 12.4, 12.7, 12.8, 16.10

### Property 12: Wire serialization round-trips dates and discriminants

For every generated result event, every error stage, and every summary, serialize then parse returns a deeply equal canonical value, with Date instants preserved and the same event/prescription discriminants. Unknown discriminants and invalid dates are rejected.

**Validates:** Requirements 13.5, 13.6, 13.7, 16.11

### Property 13: Layered cache is memory-first and time-correct

For generated keys, values, operation histories, and times around expiry, the layered cache returns a fresh memory value without persistent access, promotes a fresh persistent hit, treats expired records as misses, writes memory before/with persistent storage, and preserves computed scanner results when persistent operations fail.

**Validates:** Requirements 11.2, 11.3, 11.9, 11.10

### Property 14: Summary accounting is order-independent

For every valid permutation of a fixed set of terminal result/error events, reducing the events yields the same total, result count, error count, state counts, and complete flag. Counts equal the emitted event multiset.

**Validates:** Requirements 10.8, 10.9, 10.10

## Testing Strategy

### Recorded fixtures

New fixtures live under existing root conventions:

```text
fixtures/
├── repos/
│   ├── root-mixed/
│   │   ├── package.json
│   │   └── package-lock.json
│   ├── pnpm-modern/
│   │   ├── package.json
│   │   ├── pnpm-lock.yaml
│   │   └── pnpm-workspace.yaml
│   ├── yarn-classic/
│   ├── yarn-berry-unsupported/
│   ├── multiple-lockfiles/
│   └── no-lockfile/
├── github/contents/
│   ├── root-listing.json
│   ├── package-json.json
│   ├── package-lock.json
│   ├── symlink.json
│   └── rate-limit.json
└── scanner/sources/
    └── <recorded npm/downloads/github/osv responses>
```

The fixture repositories include direct prod/dev duplicates, scoped names, optional and peer declarations, multiple installed versions, a missing lock entry, and a workspace marker. Network fixture payloads are recorded data or minimal verbatim API-shaped responses stored for offline tests.

### End-to-end fixture test

`packages/core/src/scanner/index.test.ts` scans `fixtures/repos/root-mixed/` through `scanLoadedRepository` with fixture-backed source adapters and a fake persistent cache. It asserts:

- no live `fetch` or environment access;
- dependency and warning collection;
- exact resolved versions;
- completion-order streaming with a controlled slow package;
- ALIVE/DORMANT/DYING/DEAD/ZOMBIE handling as represented by fixtures;
- prescription success and degraded failure;
- exactly-once terminal events and summary counts;
- complete versus degraded outcomes.

### Focused unit tests

- Input normalization: shorthand, URL, trailing `.git`, invalid host/scheme/path/query.
- Local loader: directory, file, root symlink, file symlink, size boundary, cancellation, extra files.
- Remote loader: headers, one root listing, Base64, malformed payload, unsafe types, 404, both 403 classes, timeout/retry/cache.
- Manifest parser: malformed JSON/shape, deterministic order, prod/dev duplicate, non-string values, ignored section counts, workspaces.
- Lockfiles: modern pnpm importer, npm v3 direct versus nested duplicates, Yarn grouped selectors, Berry marker, malformed and mismatch.
- Version resolver: tag/alias/protocol rejection, prerelease behavior, npm 404/5xx, no satisfying actual version, metadata reuse.
- Source detailed outcomes: authoritative empty/zero versus operational failure.
- Coordinator: threshold and timer flush, bounded in-flight batches/finalizers, end-of-input flush.
- Retry: caller abort, timeout abort, abort-aware backoff, timer cleanup, non-retryable 404.
- Cache: namespace separation, codecs, persistent warning path, Prisma adapter query/upsert contract.
- Public exports and TypeScript distribution exclusion for scanner arbitrary files.

## Build and validation

Core tasks run:

```text
pnpm --filter @revenant/core test
pnpm --filter @revenant/core typecheck
pnpm --filter @revenant/core build
```

Prisma/web adapter tasks additionally run the current Prisma validation/generation command selected after dependency installation and:

```text
pnpm --filter web typecheck
pnpm --filter web build
```

No tests require `DATABASE_URL`. The checked-in migration is reviewed directly; an optional database integration run is separate from the required offline suite.

## Requirement traceability summary

- Repository inputs/loaders: Requirements 1-3.
- Manifest/root-only behavior: Requirement 4 and Requirement 17.
- Exact version resolution: Requirements 5-6.
- True batching and streaming: Requirements 7 and 10.
- Degradation and lifecycle/prescription behavior: Requirements 8-9.
- Cache and database boundary: Requirements 11 and 15.
- Cancellation: Requirement 12.
- Public/wire API: Requirements 13-14.
- Required tests: Requirement 16.
