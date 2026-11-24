# Requirements Document

## Introduction

The scanner implements blueprint section 6 in `packages/core/src/scanner/`. It loads the root package manifest from a local directory or a public GitHub repository, resolves every direct production and development dependency to an exact published version, collects package signals through the existing source modules, classifies each package, asks the prescriber for migration advice, and yields one terminal event per dependency as soon as that dependency completes.

This spec includes the prerequisites needed to make that pipeline correct: selector-aware lockfile resolution, actual published-version fallback, true cross-package source batching, explicit degraded-source outcomes, cancellation-aware retries, a public GitHub repository-content loader, layered persistent caching, JSON-safe wire types, and the Prisma/PostgreSQL cache adapter used by the web application. It does not add a web route, an MCP tool, or workspace expansion.

### Decisions for review

- **D1. Root package only.** Version 1 scans only the root `package.json`. A `workspaces` field or root `pnpm-workspace.yaml` produces a `workspace-deferred` warning. Workspace package manifests are not loaded. Implemented by Requirements 1 and 4.
- **D2. Lockfile precedence.** When several recognized lockfiles exist, the scanner uses `pnpm-lock.yaml`, then `package-lock.json`, then `yarn.lock`, and reports the ignored files. Implemented by Requirement 5.
- **D3. Selector-aware exact resolution.** Lockfile readers resolve a direct dependency by both package name and declared range. Modern pnpm root importers, npm package-lock v3 root entries, and Yarn Classic selectors are supported. A parser never chooses a different nested or duplicate installed version merely because the package name matches. Yarn Berry is rejected with a structured lockfile error in version 1. Implemented by Requirement 5.
- **D4. Lowest actual published fallback.** When the selected lockfile has no direct entry, the scanner filters the concrete version keys in npm metadata with the official `semver` package's `satisfies` behavior, sorts them by SemVer precedence, and chooses the lowest actual published match. It does not use a theoretical `minVersion`. Implemented by Requirement 6.
- **D5. Progressive microbatches.** Exact-version records enter a coordinator as soon as npm resolution finishes. The coordinator flushes at 50 records or after 25 milliseconds by default; the interval is injected in tests. The short delay allows true downloads, GitHub, and OSV batches without waiting for every npm request in the scan. Implemented by Requirement 7.
- **D6. Degraded results remain visible.** Downloads, GitHub, OSV, or prescription failures do not erase lifecycle data that is already available. The scanner yields a result with warnings and `complete: false`; OSV failure can never appear as an authoritative empty vulnerability list. Implemented by Requirements 8 and 9.
- **D7. PostgreSQL stays outside core.** Core owns a generic asynchronous cache contract and a memory-first layered cache. `apps/web` owns the Prisma implementation and schema. Tests inject a fake persistent store, and local/MCP callers may use memory only when `DATABASE_URL` is absent. Production web wiring must require Prisma. Implemented by Requirements 11 and 15.
- **D8. GitHub Contents REST API.** Remote loading lists the repository root once, then reads only recognized root files through `GET /repos/{owner}/{repo}/contents/{path}`. Implemented by Requirement 3.
- **D9. Cooperative cancellation.** An injected `AbortSignal` or consumer early return prevents new work from being scheduled and aborts active fetches where the platform permits. Retry timeouts use composed abort signals and clear every timer. Implemented by Requirement 12.
- **D10. Prescription failures degrade instead of replacing the event.** When prescribing throws, the scanner keeps the signals and verdict, attaches an incomplete empty `PrescriptionResult`, adds `prescription-failed`, and yields a result. Availability of lifecycle evidence is preferred over turning a recommendation failure into a terminal acquisition error. Implemented by Requirement 9.
- **D11. Summary is the generator return value.** `scanRepository` emits only dependency result/error events and returns `ScanSummary` when exhausted. This keeps the exactly-once terminal-event invariant simple while preserving scan metadata. Implemented by Requirement 10.

## Glossary

- **Scanner**: The public `scanRepository(input, options)` async generator.
- **Loaded_Repository**: A source-neutral collection of recognized root files supplied to `scanLoadedRepository`.
- **Repository_Input**: A discriminated local-directory input or public-GitHub input. GitHub input accepts `owner/repo` or a full `https://github.com/owner/repo` URL.
- **Local_Loader**: The filesystem loader for an authorized local directory.
- **Remote_Loader**: The GitHub REST Contents API loader under `packages/core/src/sources/github/`.
- **Manifest_Parser**: The pure `parsePackageManifest` function.
- **Direct_Dependency**: A package key declared in root `dependencies` or `devDependencies`. Optional and peer dependencies are not Direct_Dependencies in version 1.
- **Dependency_Identity**: The data known for one dependency at an event stage: package name and, when available, declared range, kind, and resolved version.
- **Lockfile_Resolver**: A selector-aware reader that resolves a Direct_Dependency to an exact version from the selected root lockfile.
- **Version_Resolver**: The stage that either accepts the exact selected lockfile version or chooses the lowest actual published version satisfying the declared range.
- **Signal_Coordinator**: The progressive microbatch coordinator that acquires npm, downloads, GitHub, and OSV outcomes and assembles `PackageSignals`.
- **Source_Outcome**: A typed outcome that distinguishes authoritative data, authoritative absence, unsupported input, and operational failure.
- **Terminal_Event**: Exactly one `result` or `error` event for a Direct_Dependency.
- **Scan_Warning**: A structured `{ code, message, source? }` notice that preserves non-fatal omissions and degraded data.
- **Scan_Error**: A structured terminal dependency failure with a stage, code, message, and retryability.
- **Complete_Result**: A result for which every applicable signal source and the prescriber completed authoritatively.
- **Degraded_Result**: A result with usable signals and a verdict but `complete: false` because one or more applicable sources or prescription generation failed.
- **Evaluation_Time**: The one `Date` captured at scan start and passed to every classifier and prescriber call in that scan.
- **Aggregate_Signal_Cache**: The 24-hour cache keyed by normalized `name@version`, storing only complete assembled signal records.
- **Persistent_Cache**: The injected asynchronous cache store implemented with Prisma in `apps/web` and with a fake in tests.
- **Wire_Event**: The JSON-safe representation of a Scan_Event, with dates encoded as ISO 8601 strings.

## Requirements

### Requirement 1: Repository inputs and root-only scope

**User Story:** As a caller, I want to scan either a local project or a public GitHub repository through one explicit API, so that the same engine supports future MCP and web integrations without guessing what a string means.

#### Acceptance Criteria

1. THE Scanner SHALL accept a discriminated Repository_Input of `{ type: "local", path: string }` or `{ type: "github", repo: string }`.
2. WHEN a GitHub Repository_Input contains `owner/repo`, THE Scanner SHALL normalize it to a canonical lowercase-host repository identity while preserving the owner and repository spelling.
3. WHEN a GitHub Repository_Input contains a full `https://github.com/owner/repo` URL, THE Scanner SHALL normalize it to the same canonical repository identity as `owner/repo`, removing one trailing `.git` suffix and ignoring a trailing slash.
4. IF a GitHub Repository_Input uses a non-HTTPS scheme, a host other than `github.com`, credentials, query text, a fragment, extra path segments, an empty owner or repository, `.` or `..`, or characters outside the accepted owner/repository grammar, THEN THE Scanner SHALL reject it before any external request.
5. THE Scanner SHALL load and scan only files at the repository root in version 1.
6. WHEN the root manifest contains `workspaces` or the root listing contains `pnpm-workspace.yaml`, THE Scanner SHALL add one `workspace-deferred` warning to the Scan_Summary and SHALL NOT load workspace package manifests.

### Requirement 2: Safe local repository loading

**User Story:** As an MCP user scanning my checkout, I want the scanner to read only expected files without executing code or escaping the selected directory.

#### Acceptance Criteria

1. WHEN the Local_Loader receives a path, THE Local_Loader SHALL resolve it to an absolute path and verify with non-following filesystem metadata that the supplied path exists, is a directory, and is not a symbolic link.
2. IF the supplied local path is missing, is not a directory, or is a symbolic link, THEN THE Local_Loader SHALL throw a structured scan-level input exception before parsing a manifest.
3. THE Local_Loader SHALL read only `package.json`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, and `pnpm-workspace.yaml` from the resolved root.
4. THE Local_Loader SHALL reject a recognized root file that is a symbolic link, is not a regular file, resolves outside the root, or exceeds the configured size limit.
5. THE Local_Loader SHALL enforce a default maximum of 1 MiB for `package.json` and `pnpm-workspace.yaml` and 10 MiB for each lockfile, with lower limits injectable for tests.
6. THE Local_Loader SHALL NOT execute repository code, install packages, evaluate configuration, recurse into directories, or read files outside the resolved root.
7. WHEN cancellation is observed before or during a local read, THE Local_Loader SHALL stop before starting another file read and propagate cancellation.

### Requirement 3: Public GitHub repository loading

**User Story:** As a web user, I want the scanner to read a public repository without cloning or running it, so that a scan is bounded and safe.

#### Acceptance Criteria

1. THE Remote_Loader SHALL make every external request through `packages/core/src/sources/github/`; before any Contents request or cache read, it SHALL request `GET /repos/{owner}/{repo}`, require `private === false`, and reject a private repository with non-retryable `private-repository-not-supported` without reading or caching its contents.
2. THE Remote_Loader SHALL use `GET /repos/{owner}/{repo}/contents/{path}` for content, send `X-GitHub-Api-Version: 2022-11-28` and an optional `Authorization: Bearer <token>` header, use `Accept: application/vnd.github+json` for the root listing and files no larger than 1 MiB, and use `Accept: application/vnd.github.raw+json` for lockfiles larger than 1 MiB.
3. THE Remote_Loader SHALL fetch the root directory listing once and then request only recognized root files present in that listing.
4. WHEN a recognized remote file is no larger than 1 MiB and its response has `type: "file"`, `encoding: "base64"`, valid Base64 content, and an allowed size, THE Remote_Loader SHALL decode it to UTF-8 and add it to the Loaded_Repository; WHEN a recognized lockfile is larger than 1 MiB and no larger than 10 MiB, THE Remote_Loader SHALL instead request raw media, validate the response byte length, decode UTF-8 fatally, and add it to the Loaded_Repository.
5. IF a recognized entry or response is a symbolic link, submodule, directory, unsupported object type, malformed payload, exceeds 1 MiB for `package.json` or `pnpm-workspace.yaml`, or exceeds 10 MiB for a lockfile, THEN THE Remote_Loader SHALL reject the repository with a structured scan-level loading exception.
6. WHEN GitHub returns HTTP 404 for the repository metadata request, THE Remote_Loader SHALL report a non-retryable `repository-not-found` exception distinct from authorization and operational failures.
7. WHEN GitHub returns HTTP 403, THE Remote_Loader SHALL inspect rate-limit response headers and report `github-rate-limited` with retryability and reset metadata when rate-limited; otherwise it SHALL report `github-forbidden` without claiming the repository is missing.
8. WHEN GitHub returns a retryable status, timeout, or transport failure, THE Remote_Loader SHALL use the shared retry policy with backoff and preserve the final failure as an operational exception.
9. THE Remote_Loader SHALL use a dedicated persistent-cache namespace for remote file listings and contents and a 24-hour TTL.
10. THE Remote_Loader SHALL pass the caller's AbortSignal to every request and retry wait.

### Requirement 4: Manifest parsing and direct dependency collection

**User Story:** As a maintainer, I want a deterministic list of only direct production and development dependencies, so that every emitted grave corresponds to a dependency I declared.

#### Acceptance Criteria

1. IF `package.json` is absent, unreadable, invalid JSON, not a JSON object, or has a `dependencies` or `devDependencies` member that is present but not an object, THEN THE Scanner SHALL throw a structured scan-level manifest exception and SHALL NOT start source acquisition.
2. THE Manifest_Parser SHALL be pure and SHALL collect every own enumerable key of `dependencies` and `devDependencies` in ascending UTF-16 code-unit name order.
3. WHEN a package appears only in `dependencies`, THE Manifest_Parser SHALL collect it with kind `prod`.
4. WHEN a package appears only in `devDependencies`, THE Manifest_Parser SHALL collect it with kind `dev`.
5. WHEN a package appears in both sections, THE Manifest_Parser SHALL collect it once using the production range and kind `prod` and SHALL attach one `duplicate-dependency` warning that identifies both declarations.
6. WHEN a Direct_Dependency value is not a string or its name fails the scanner grammar (total length 1–214; unscoped or exactly `@scope/name`; each segment starts with an ASCII alphanumeric; remaining characters limited to ASCII alphanumerics, `.`, `_`, `~`, and `-`; no percent escapes, controls, backslashes, extra slashes, `.` or `..` segments), THE Manifest_Parser SHALL retain a partial Dependency_Identity and produce a dependency failure at stage `manifest`; it SHALL NOT send that dependency to version or source requests. Uppercase letters SHALL remain accepted for legacy npm package names.
7. WHEN `optionalDependencies` is a non-empty object, THE Manifest_Parser SHALL ignore its entries and add one `optional-dependencies-ignored` warning with the number of ignored keys.
8. WHEN `peerDependencies` is a non-empty object, THE Manifest_Parser SHALL ignore its entries and add one `peer-dependencies-ignored` warning with the number of ignored keys.
9. THE Manifest_Parser SHALL expose whether the manifest has a `workspaces` declaration without expanding it.
10. THE Manifest_Parser SHALL leave its input unchanged.

### Requirement 5: Lockfile selection and exact direct resolution

**User Story:** As a maintainer, I want the scanner to resolve the version selected for my direct dependency, so that it never reports signals for an unrelated duplicate installation.

#### Acceptance Criteria

1. WHEN `pnpm-lock.yaml` exists, THE Scanner SHALL select it even if another recognized lockfile exists.
2. WHEN `pnpm-lock.yaml` is absent and `package-lock.json` exists, THE Scanner SHALL select `package-lock.json` even if `yarn.lock` exists.
3. WHEN only `yarn.lock` exists, THE Scanner SHALL select `yarn.lock`.
4. WHEN more than one recognized lockfile exists, THE Scanner SHALL add one `multiple-lockfiles` warning naming the selected and ignored files in precedence order.
5. THE Lockfile_Resolver SHALL resolve a dependency by package name, exact declared range, and dependency kind rather than by package name alone.
6. WHEN parsing modern pnpm lockfiles, THE Lockfile_Resolver SHALL read the root importer `importers["."]`, match its dependency `specifier` to the declared range, and extract only that direct entry's concrete version while removing peer and integrity suffixes without changing SemVer content.
7. WHEN parsing npm package-lock version 3, THE Lockfile_Resolver SHALL use the root package declaration and its corresponding direct `node_modules/<name>` package entry and SHALL NOT select a nested `node_modules` occurrence.
8. WHEN parsing Yarn Classic, THE Lockfile_Resolver SHALL match the dependency's exact selector among grouped selectors and extract that selector's concrete version.
9. IF `yarn.lock` is a Yarn Berry lockfile, THEN THE Lockfile_Resolver SHALL produce a structured `unsupported-yarn-berry` lockfile failure for each Direct_Dependency rather than applying the Yarn Classic parser.
10. IF a selected lockfile is malformed or unsupported, THEN THE Scanner SHALL produce one terminal `error` event at stage `lockfile` for every otherwise valid Direct_Dependency and SHALL NOT start downstream source requests for those dependencies.
11. WHEN the selected lockfile contains a direct entry whose concrete version does not satisfy the declared range, THE Scanner SHALL produce a non-retryable `lockfile-range-mismatch` error for that dependency and SHALL NOT substitute another installed occurrence.
12. WHEN the selected lockfile has no matching direct entry for a dependency, THE Scanner SHALL send that dependency to published-version fallback.
13. WHEN no recognized lockfile exists, THE Scanner SHALL send every otherwise valid Direct_Dependency to published-version fallback.
14. THE lockfile selection and resolution result SHALL be deterministic for equal file contents and manifest declarations.

### Requirement 6: Published-version fallback and unsupported specifications

**User Story:** As a maintainer without a usable lock entry, I want Revenant to choose a version that npm actually published and my declaration accepts, so that every later source receives a concrete package version.

#### Acceptance Criteria

1. BEFORE range evaluation, THE Version_Resolver SHALL reject npm tags, npm aliases, Git URLs, HTTP URLs, `file:`, `link:`, `workspace:`, and other non-registry protocols with a structured non-retryable error at stage `version-resolution`.
2. IF a declared string is not a valid npm SemVer range, THEN THE Version_Resolver SHALL emit an `invalid-version-range` error at stage `version-resolution`.
3. WHEN published-version fallback is required, THE Version_Resolver SHALL obtain the package's abbreviated npm metadata and enumerate only valid concrete version keys from its `versions` object.
4. THE Version_Resolver SHALL use the official npm `semver` package to retain only published versions for which `satisfies(version, declaredRange)` is true under default prerelease behavior.
5. THE Version_Resolver SHALL sort the retained actual versions by SemVer precedence with `compare` and choose the first version.
6. THE Version_Resolver SHALL NOT use `minVersion`, construct a theoretical version, or send a range string to downloads, GitHub, OSV, classification, or prescription stages as a resolved version.
7. IF npm authoritatively returns 404, THEN THE Version_Resolver SHALL emit a non-retryable `npm-package-not-found` error at stage `version-resolution`.
8. IF npm metadata is unavailable after retries, THEN THE Version_Resolver SHALL emit a retryable `npm-unavailable` error at stage `version-resolution`.
9. IF no actual published version satisfies a valid range, THEN THE Version_Resolver SHALL emit a non-retryable `no-published-version-satisfies-range` error at stage `version-resolution`.
10. WHEN a lockfile supplies a satisfying exact version, THE Version_Resolver SHALL use that version and SHALL reuse any npm metadata fetched later rather than requiring duplicate metadata acquisition.
11. BEFORE adding or changing the `semver` dependency during implementation, THE implementer SHALL run `npm view semver version` and pin the returned exact version.

### Requirement 7: Progressive source batching and bounded work

**User Story:** As a user scanning many dependencies, I want early packages to appear quickly while shared APIs are still called in efficient batches.

#### Acceptance Criteria

1. THE Signal_Coordinator SHALL run at most 8 npm metadata/latest records at one time, counting each package record as in flight until both required npm operations for that record settle.
2. WHEN a package has exact version and npm signal data, THE Signal_Coordinator SHALL enqueue it immediately without waiting for slower npm records.
3. THE Signal_Coordinator SHALL flush an open microbatch when it reaches 50 records or its flush interval expires, whichever occurs first.
4. THE Signal_Coordinator SHALL use a default flush interval of 25 milliseconds and SHALL allow a scheduler or interval override in tests.
5. FOR EACH flushed microbatch, THE Signal_Coordinator SHALL issue one bulk downloads operation for the eligible unscoped package names, while preserving the existing required handling for scoped names.
6. FOR EACH flushed microbatch, THE Signal_Coordinator SHALL group supported GitHub repository URLs into GraphQL requests containing at most 50 repositories each.
7. FOR EACH flushed microbatch, THE Signal_Coordinator SHALL submit package/version queries through OSV querybatch rather than singleton query calls.
8. THE Signal_Coordinator SHALL NOT use `fetchPackageSignalsBatch` as its batching implementation.
9. WHEN group source calls settle, THE Signal_Coordinator SHALL assemble and complete each package independently and SHALL submit classification/prescription work to a bounded concurrency pool.
10. WHEN one package's npm acquisition or downstream prescription remains pending, THE Signal_Coordinator SHALL yield any other completed package without waiting for the pending package.
11. THE Signal_Coordinator SHALL respect source rate limits and SHALL keep all concurrency and microbatch limits configurable downward in tests.

### Requirement 8: Source outcome semantics and degradation

**User Story:** As a developer, I want missing evidence distinguished from evidence of absence, so that an outage cannot falsely declare a package safe or dead.

#### Acceptance Criteria

1. THE source adapters used by the Signal_Coordinator SHALL return typed Source_Outcomes that distinguish authoritative data, authoritative not-found, unsupported input, and operational failure.
2. WHEN downloads acquisition fails, THE Scanner SHALL set `weeklyDownloads` to null, attach `downloads-unavailable`, set the result `complete` to false, and continue classification.
3. WHEN a GitHub token is absent, a repository URL uses an unsupported host, a request is rate-limited, times out, returns a transient failure, or has an operational GraphQL error, THE Scanner SHALL set `repoStatus` to `unknown`, attach a precise GitHub warning, set `complete` to false, and continue classification.
4. WHEN npm metadata declares no repository URL, THE Scanner SHALL set `repoStatus` to `unknown` without claiming that a repository is missing.
5. ONLY WHEN GitHub authoritatively returns no repository for a valid supported owner/name without an operational error SHALL the GitHub source produce `repoStatus: "missing"`.
6. THE implementation SHALL change the current GitHub null parsing contract so that null caused by missing credentials, unsupported hosts, or operational failure cannot become `missing`.
7. WHEN OSV querybatch, full-record hydration, parsing, timeout, or transport fails for a package, THE Scanner SHALL attach `osv-unavailable`, set the result `complete` to false, and continue classification with an explicitly incomplete vulnerability outcome.
8. THE Scanner SHALL NOT represent an OSV operational failure as an authoritative complete empty vulnerability list.
9. WHEN every applicable source completes authoritatively, THE Scanner SHALL preserve source-provided zero values and empty lists and SHALL NOT add an unavailable warning.
10. THE Scanner SHALL include every degradation warning relevant to a dependency in that dependency's result event and SHALL include repository-wide warnings in the Scan_Summary.

### Requirement 9: Classification, prescriptions, and one evaluation time

**User Story:** As a developer, I want every package judged consistently and useful lifecycle evidence preserved even if recommendation generation fails.

#### Acceptance Criteria

1. THE Scanner SHALL capture one Evaluation_Time before dependency work begins.
2. THE Scanner SHALL pass the same Evaluation_Time object value to every `classify(signals, now)` and `prescribe(signals, now, deps)` call in the scan.
3. WHEN a dependency's PackageSignals are assembled, THE Scanner SHALL compute its LifecycleVerdict with the existing pure Classifier.
4. THE Scanner SHALL call the existing Prescriber with one e18e index and one injected or default candidate fetcher shared for the scan.
5. WHEN the Prescriber succeeds, THE Scanner SHALL include its returned Prescription_Result and SHALL combine its `complete` value with source completeness.
6. IF the Prescriber throws or rejects, THEN THE Scanner SHALL include an empty Prescription_Result carrying the dependency package name, the computed verdict state, empty prescriptions, empty rejected candidates, and `complete: false`; attach `prescription-failed`; set the scan result `complete` to false; and yield a result rather than an error event.
7. THE Scanner SHALL NOT discard PackageSignals or a LifecycleVerdict because prescription generation failed.
8. FOR EVERY successful result, the included LifecycleVerdict SHALL equal `classify(result.signals, Evaluation_Time)`.

### Requirement 10: Streaming events and complete accounting

**User Story:** As a streaming consumer, I want every direct dependency represented exactly once, so that progress, errors, and final counts remain trustworthy regardless of completion order.

#### Acceptance Criteria

1. THE Scanner SHALL expose `scanRepository(input, options): AsyncGenerator<ScanEvent, ScanSummary>`.
2. THE ScanEvent union SHALL contain a success variant `{ type: "result", dependency, signals, verdict, prescriptions, warnings, complete }` and a failure variant `{ type: "error", dependency, stage, code, message, retryable }`.
3. THE failure `stage` SHALL be one of `manifest`, `lockfile`, `version-resolution`, `npm`, `downloads`, `github`, `osv`, or `prescription`.
4. FOR EVERY Direct_Dependency collected from `dependencies` or `devDependencies`, THE Scanner SHALL yield exactly one Terminal_Event unless the caller cancels the scan.
5. THE Scanner SHALL never yield both a result and an error for the same normalized Direct_Dependency and SHALL never yield a duplicate event because the dependency appeared in both production and development sections.
6. THE Scanner SHALL yield Terminal_Events in completion order rather than manifest order.
7. IF `package.json` is missing or structurally invalid, THEN THE Scanner SHALL throw a scan-level manifest exception instead of yielding dependency events.
8. WHEN the generator reaches normal completion, THE Scanner SHALL return a ScanSummary containing canonical input identity, Evaluation_Time, total direct dependencies, result count, error count, counts by lifecycle state, repository warnings, and an overall `complete` flag.
9. THE ScanSummary lifecycle counts SHALL equal the emitted result verdicts, the result and error counts SHALL sum to the total Direct_Dependency count, and its values SHALL be independent of event completion order.
10. THE ScanSummary SHALL mark `complete` false when any emitted result is degraded or any dependency error occurred.

### Requirement 11: Memory-first and persistent caching

**User Story:** As an operator, I want repeated scans to reuse fresh evidence without coupling the core engine to one database client.

#### Acceptance Criteria

1. `packages/core` SHALL define a generic asynchronous Persistent_Cache interface whose operations accept a namespace, key, value, expiry, Evaluation_Time, and optional AbortSignal without importing Prisma or a web framework.
2. `packages/core` SHALL provide a layered cache that checks memory first, then Persistent_Cache, promotes persistent hits into memory, and writes successful values to both layers.
3. THE layered cache SHALL use a 24-hour default TTL and SHALL evaluate expiry against an injected time.
4. WHEN a lockfile supplies an exact dependency version, THE Signal_Coordinator SHALL check the Aggregate_Signal_Cache with normalized `name@version` before any npm or other source call; WHEN fallback must discover the version, it SHALL fetch npm metadata first and check the same cache immediately after choosing the exact version.
5. WHEN a complete aggregate cache record is found for a lock-resolved dependency, THE Signal_Coordinator SHALL skip npm, downloads, GitHub, and OSV; WHEN found after fallback metadata resolution, it SHALL skip npm latest, downloads, GitHub, and OSV.
6. WHEN signal acquisition completes authoritatively, THE Signal_Coordinator SHALL store the assembled PackageSignals and completeness metadata in the Aggregate_Signal_Cache.
7. THE Signal_Coordinator SHALL NOT store a degraded aggregate record as a complete cache hit.
8. THE Remote_Loader SHALL use a separate cache namespace from aggregate package signals.
9. WHEN Persistent_Cache is absent, THE layered cache SHALL operate with memory only.
10. IF a persistent read fails, THEN THE layered cache SHALL continue as a cache miss with a structured warning; IF a persistent write fails, THEN it SHALL preserve the computed result and report a structured warning.
11. Tests SHALL use an injected fake Persistent_Cache and SHALL NOT require PostgreSQL.

### Requirement 12: Cancellation-aware retry and scheduling

**User Story:** As a caller who no longer needs a scan, I want cancellation to stop new work promptly and release timers and network requests.

#### Acceptance Criteria

1. THE Scanner SHALL accept an optional AbortSignal in ScanOptions.
2. WHEN the caller's AbortSignal is already aborted, THE Scanner SHALL schedule no loader, source, classification, or prescription work and SHALL propagate an abort exception.
3. WHEN the caller aborts during a scan, THE Scanner SHALL stop admitting new dependency and microbatch work, abort active fetches where supported, clear pending flush and retry timers, and settle without yielding new Terminal_Events after cancellation is observed.
4. WHEN a consumer calls `return()` or exits the async iterator early, THE Scanner's iterator wrapper SHALL abort its internal controller before delegating to the underlying generator's `return()`, then perform normal cleanup; this SHALL interrupt an operation currently blocking `next()` rather than waiting for it to settle.
5. THE shared retry utility SHALL compose caller cancellation with its per-attempt timeout using AbortController and SHALL pass the composed signal to the request operation.
6. THE shared retry utility SHALL abort a timed-out attempt rather than only racing and abandoning its promise.
7. THE shared retry utility SHALL clear timeout and backoff timers on success, failure, or cancellation and SHALL NOT retry an abort caused by caller cancellation.
8. THE Scanner SHALL check cancellation immediately before each newly scheduled npm record, microbatch flush, source call, classification, prescription, cache operation, and event yield.

### Requirement 13: Public API, source-neutral testing, and wire format

**User Story:** As a web or MCP implementer, I want stable core APIs and JSON-safe events, so that transports do not duplicate scanner logic or lose date values.

#### Acceptance Criteria

1. `packages/core/src/scanner/` SHALL export `scanRepository`, the pure `parsePackageManifest`, and source-neutral `scanLoadedRepository(files, depsOrOptions)` for offline tests and alternate loaders.
2. `scanLoadedRepository` SHALL depend only on Loaded_Repository contents and injected source, cache, scheduler, classifier, and prescriber dependencies; it SHALL NOT read the filesystem, environment, or network directly.
3. `packages/core/src/types.ts` SHALL define ScanInput, ScanWarning, ScanErrorStage, ScanEvent, ScanSummary, and their JSON-safe wire counterparts once for all consumers.
4. `packages/core/src/index.ts` SHALL export the scanner entry points and public scanner types.
5. THE event serializer SHALL convert every Date in PackageSignals and ScanSummary to a valid ISO 8601 string while preserving nulls, arrays, discriminants, warning codes, error stages, and numeric values.
6. THE event deserializer SHALL reject unknown discriminants, invalid date strings, and structurally invalid payloads rather than coercing them.
7. FOR EVERY valid ScanEvent and ScanSummary, serializing and then deserializing SHALL preserve the original value including Date instants and discriminated-union variants.
8. THE scanner's test-only arbitrary generators SHALL be excluded from the core distribution build consistently with the existing TypeScript exclusions.

### Requirement 14: Token and environment handling

**User Story:** As an operator, I want GitHub credentials injected explicitly and never exposed, so that scans remain safe across web and local environments.

#### Acceptance Criteria

1. ScanOptions SHALL accept an optional GitHub token and SHALL pass it only to GitHub source adapters.
2. `packages/core` SHALL NOT read `process.env`, load `.env.local`, log a token, persist a token, include a token in cache keys, events, warnings, errors, or serialized output.
3. Future web wiring SHALL pass `process.env.GITHUB_TOKEN` from server-only code to ScanOptions and SHALL NOT expose it to client bundles.
4. A scanner CLI or example MAY load the repository-root `.env.local` for local execution, but it SHALL NOT print or write loaded secret values and SHALL allow an explicitly supplied option to take precedence.
5. `.env.example` SHALL remain the authoritative list of required variable names and SHALL contain placeholders rather than credentials.

### Requirement 15: Prisma/PostgreSQL adapter boundary

**User Story:** As the web operator, I want a production persistent cache backed by PostgreSQL while keeping the scanner portable for local and MCP callers.

#### Acceptance Criteria

1. `apps/web` SHALL own the Prisma schema, generated client setup, migration, and adapter that implements the core Persistent_Cache interface.
2. THE Prisma schema SHALL store cache namespace, cache key, JSON value, expiry time, and update time; SHALL enforce uniqueness for namespace plus key; and SHALL index expiry time.
3. THE Prisma adapter SHALL read only unexpired records, delete or ignore expired records, and upsert writes without exposing Prisma types to `packages/core`.
4. THE Prisma adapter SHALL support separate namespaces for aggregate package signals, remote GitHub contents, and future scan summaries.
5. WHEN `DATABASE_URL` is absent in local or MCP use, THE Scanner SHALL permit memory-only caching.
6. WHEN production web code constructs scanner dependencies, it SHALL require a configured Prisma adapter and SHALL fail configuration explicitly rather than silently using memory only.
7. BEFORE adding or changing scanner, Prisma, adapter, dotenv, type-declaration, or TypeScript dependencies during implementation, THE implementer SHALL query each package's current version and Prisma release tags, pin exact checked versions, and keep the Prisma CLI, client, and PostgreSQL adapter on one stable release line rather than mixing a prerelease CLI with a stable client.
8. THE Prisma migration SHALL be checked into the repository, and adapter tests SHALL use a fake or mocked Prisma boundary unless an explicit database integration environment is configured.

### Requirement 16: Required property and fixture tests

**User Story:** As a maintainer, I want concurrency, accounting, degradation, and serialization guarantees checked over many generated cases, so that timing-dependent bugs do not hide behind a few examples.

#### Acceptance Criteria

1. THE scanner implementation SHALL include adjacent `*.pbt.test.ts` fast-check tests with at least 100 runs for every property listed in the design document.
2. THE property suite SHALL prove exactly one Terminal_Event per Direct_Dependency with no duplicates independent of completion order.
3. THE property suite SHALL prove that a slower package does not prevent an earlier-ready package from being emitted.
4. THE property suite SHALL prove npm concurrency never exceeds 8, GitHub batches never exceed 50, OSV uses querybatch, and eligible unscoped downloads use bulk requests.
5. THE property suite SHALL prove deterministic dependency collection and lockfile precedence.
6. THE property suite SHALL prove production declarations win production/development duplicates.
7. THE property suite SHALL prove successful events use one Evaluation_Time and contain the verdict returned by `classify` for that time.
8. THE property suite SHALL prove unsupported protocols and unresolved or invalid ranges never reach downstream source requests.
9. THE property suite SHALL prove GitHub operational failure never becomes `missing` and OSV failure never appears complete with authoritative zero vulnerabilities.
10. THE property suite SHALL prove cancellation prevents new scheduling after cancellation is observed.
11. THE property suite SHALL prove wire serialization round-trips dates and discriminants.
12. Unit tests SHALL use recorded source and lockfile fixtures, and an offline end-to-end test SHALL scan a fixture repository under `fixtures/repos/` without live network access.
13. Tests SHALL cover modern pnpm root importers, package-lock v3 direct entries, Yarn Classic grouped selectors, Yarn Berry rejection, multiple installed versions, malformed lockfiles, missing lock entries, ignored optional and peer counts, workspace warning, local path boundaries, and remote loader response classes.

### Requirement 17: Scope boundaries

**User Story:** As a reviewer, I want this scanner change separated from transport features and deferred workspace expansion, so that the core pipeline can be reviewed and shipped independently.

#### Acceptance Criteria

1. THE implementation SHALL add scanner engine code under `packages/core/src/scanner/`, required source prerequisites under `packages/core/src/sources/`, lockfile improvements under `packages/core/src/lockfile/`, generic cache code in `packages/core`, and only the Prisma adapter/schema/migration under `apps/web`.
2. THE implementation SHALL NOT add a Next.js scan route, Server-Sent Events route, graveyard page, badge route, MCP tool, or Kiro power behavior.
3. THE implementation SHALL NOT expand workspaces or scan nested package manifests.
4. THE implementation SHALL NOT run repository code or user tests.
5. THE task plan SHALL use real leaf implementation and test tasks, require small commits after completed tasks, and SHALL NOT include checkpoint-only tasks.
