# Implementation Plan: Scanner

## Overview

Implement the root-only scanner in dependency waves. Start with dependency pinning, cancellation-aware retry, cache boundaries, and public types. Then add safe loaders, deterministic manifest and selector-aware lockfile parsing, actual published-version resolution, detailed source outcomes, the progressive microbatch coordinator, and the public async generator. Finish with every required property test and the offline fixture-repository scan.

Every property test is required, lives next to the implementation as `*.pbt.test.ts`, and runs fast-check at least 100 times. Unit tests accompany the leaf task that introduces or changes behavior. Each numbered leaf task is one small commit unit during implementation. Do not commit while authoring or reviewing this spec.

The scanner must not use `fetchPackageSignalsBatch` as its batching implementation. It must call the detailed source primitives through its own progressive coordinator. Workspace discovery ends at a warning; no task expands nested package manifests. No task adds a web route or MCP tool.

Unless a task is limited to `apps/web`, finish it with:

```text
pnpm --filter @revenant/core test
pnpm --filter @revenant/core typecheck
```

Tasks that change public core output also run `pnpm --filter @revenant/core build`. Tasks that change Prisma or the web adapter additionally run Prisma validation/generation, `pnpm --filter web typecheck`, and `pnpm --filter web build`.

## Tasks

- [ ] 1. Build dependency, retry, and cache foundations
  - [x] 1.1 Verify current package versions and pin scanner dependencies
    - Implementation note: pinned semver 7.8.6, @types/semver 7.8.0, stable Prisma CLI/client/adapter 7.10.1 instead of the Prisma 8 RC, dotenv 18.0.10, and web TypeScript 5.9.3.
    - Run `npm view semver version`, `npm view @types/semver version`, `npm view prisma dist-tags`, `npm view prisma@prev version`, `npm view @prisma/client version`, `npm view @prisma/adapter-pg version`, `npm view dotenv version`, and `npm view typescript@5.9 version` immediately before editing package manifests; record the outputs. Because `prisma@latest` currently points to an 8.0 release candidate while the client remains on stable 7.10.1, use the matched stable Prisma 7.10.1 line rather than mixing release channels.
    - Pin `semver` and its current type declarations in `packages/core`. Pin the matched stable `prisma`, `@prisma/client`, `@prisma/adapter-pg`, and `dotenv` versions in `apps/web`, and update web TypeScript to a checked current 5.9 release required by Prisma 7. Add a web-only Node engine of `>=20.19.0`; keep core/MCP Node 18 compatibility.
    - Update the pnpm lockfile and verify core/web package installation without adding unrelated dependencies.
    - _Requirements: 6.11, 15.7_

  - [ ] 1.2 Make retry cancellation-aware and update existing source call sites
    - Change `fetchWithRetry` to pass a per-attempt AbortSignal, compose caller cancellation with timeout cancellation, abort timed-out work, implement abort-aware backoff, and clear every timeout/listener in `finally`.
    - Preserve existing `shouldRetry` behavior and ensure caller abort is never retried.
    - Update every current source caller to accept the new callback signal and pass it to `fetch`; keep external behavior unchanged outside cancellation.
    - Extend `packages/core/src/utils/retry.test.ts` with success, retry, non-retryable, timeout-aborts-operation, caller-abort, backoff-abort, and fake-timer cleanup cases.
    - _Requirements: 3.8, 3.10, 12.5, 12.6, 12.7_

  - [x] 1.3 Implement generic persistent and layered cache contracts in core
    - Refactor or extend `packages/core/src/cache.ts` with `PersistentCache<T>`, cache context/outcome types, codecs, namespaces, and `LayeredCache<T>` using memory first and optional persistent storage second.
    - Keep the 24-hour default TTL, inject time, promote persistent hits into memory, and return structured read/write warnings without failing computed work.
    - Add unit tests for memory hits, persistent promotion, expiry boundaries, codecs, memory-only operation, namespace isolation, and persistent read/write failure.
    - _Requirements: 11.1, 11.2, 11.3, 11.8, 11.9, 11.10, 11.11_

  - [ ] 1.4 Write property test for layered-cache ordering and expiry
    - Add `packages/core/src/cache.pbt.test.ts`, at least 100 runs, with generated keys, operation histories, expiry boundaries, and failing persistent stores.
    - **Property 13: Layered cache is memory-first and time-correct**
    - **Validates: Requirements 11.2, 11.3, 11.9, 11.10**

  - [ ] 1.5 Add the Prisma schema, migration, and web cache adapter
    - Add `apps/web/prisma/schema.prisma` and Prisma 7 `prisma.config.ts` with the `CacheEntry` composite key and expiry index from the design; generate the client to an app-local server-only path and check in a migration under `apps/web/prisma/migrations/`.
    - Add server-only Prisma client setup using `@prisma/adapter-pg` and `apps/web/src/server/cache/prisma-cache.ts` implementing `PersistentCache<JsonValue>` through an injected client.
    - Require `DATABASE_URL` when production web composition constructs the adapter; leave core/local/MCP memory-only composition valid.
    - Add mocked adapter tests for fresh/expired reads, optional deletion, upsert, namespace isolation, and production missing-configuration failure. Tests must not require PostgreSQL.
    - Validate/generate Prisma, then run web typecheck and build.
    - _Requirements: 11.1, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.8, 17.1_

- [ ] 2. Define scanner and wire types
  - [x] 2.1 Add canonical scanner types and internal error constructors
    - Add `ScanInput`, `ScanWarning`, `PartialDependencyIdentity`, `ScanErrorStage`, result/error event variants, `ScanEvent`, `ScanSummary`, repository file types, and JSON-safe wire counterparts to `packages/core/src/types.ts` as designed.
    - Add internal typed error/warning constructors under `packages/core/src/scanner/` that sanitize messages and never include credentials or raw secret-bearing headers.
    - Add compile-time/exhaustiveness unit tests for every event discriminant and error stage.
    - _Requirements: 10.2, 10.3, 13.3, 14.2_

  - [ ] 2.2 Implement strict event and summary wire serialization
    - Add `packages/core/src/scanner/wire.ts` with serializer/parser pairs for the explicit wire interfaces defined in `packages/core/src/types.ts`.
    - Convert all scanner Date fields to canonical ISO strings; validate required nested fields, discriminants, dates, nulls, numbers, warnings, verdicts, and prescription variants on parse.
    - Add table-driven tests for result/error variants, every error stage, every prescription kind, invalid dates, unknown discriminants, and missing fields.
    - _Requirements: 13.5, 13.6_

  - [ ] 2.3 Write property test for scanner wire round trips
    - Add `packages/core/src/scanner/wire.pbt.test.ts` and test-only arbitraries for all event variants and summaries, at least 100 runs.
    - **Property 12: Wire serialization round-trips dates and discriminants**
    - **Validates: Requirements 13.5, 13.6, 13.7, 16.11**

- [ ] 3. Implement safe repository loading
  - [ ] 3.1 Implement explicit scan-input normalization
    - Add a pure normalizer for discriminated local/GitHub inputs; support `owner/repo` and equivalent `https://github.com/owner/repo[.git][/ ]` forms without inferring input kind.
    - Validate scheme, hostname, credentials, query, fragment, segment count, `.`/`..`, owner grammar, and repository grammar before a source call.
    - Add generated valid shorthand/URL equivalence tests and table-driven invalid boundary tests.
    - _Requirements: 1.1, 1.2, 1.3, 1.4_

  - [ ] 3.2 Implement the non-recursive local loader
    - Add `packages/core/src/scanner/local-loader.ts` using injected filesystem methods for tests; resolve and `lstat` the supplied root, reject root/file symlinks and non-regular files, enforce root containment and configured size limits, and read only recognized root files.
    - Check cancellation before each metadata/read operation; never execute code, recurse, or invoke a shell.
    - Add temporary-filesystem tests for valid directories, missing/file/symlink roots, unreadable `package.json` mapped to `ScanManifestError`, unreadable lockfiles mapped to loading/lockfile errors, symlinked recognized files, size at/over limits, extra files, root containment, and cancellation between reads.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 17.4_

  - [ ] 3.3 Add GitHub Contents parser fixtures and pure parser
    - Record or add API-shaped fixtures under `fixtures/github/contents/` for a root listing, Base64 package/small-lockfile responses, a raw lockfile response above 1 MiB, malformed payload, symlink, submodule, oversized file metadata, repository 404, forbidden response, and rate-limit response.
    - Add `packages/core/src/sources/github/contents-parser.ts` and `contents-parser.test.ts`; validate entry/file shapes, reject unsafe types, enforce 1 MiB for manifests and 10 MiB for lockfiles, verify Base64/size or raw byte length as applicable, and decode UTF-8 fatally.
    - _Requirements: 3.3, 3.4, 3.5, 16.13_

  - [ ] 3.4 Implement the cached GitHub REST Contents loader
    - Add `packages/core/src/sources/github/contents-fetcher.ts`; before every cache/content access, fetch repository metadata and reject `private: true`, then fetch the root once and only recognized listed files, using GitHub JSON media for the listing/files up to 1 MiB and raw media for lockfiles larger than 1 MiB and no larger than 10 MiB, with the API-version header and optional Bearer token.
    - Add typed private-repository, 404, forbidden, rate-limit, retryable operational, and malformed-response errors; never cache or read contents until public visibility is confirmed, and do not follow `download_url`.
    - Use AbortSignal-aware retry and the `github-contents-v1` layered-cache namespace with 24-hour TTL.
    - Add stubbed-fetch tests for URL encoding, headers with/without token, public/private visibility, no content/cache access for private repositories, one root listing, recognized request set, cache hit after a fresh public check, 404, both 403 classes, transient retry, timeout, and abort propagation.
    - _Requirements: 3.1, 3.2, 3.3, 3.6, 3.7, 3.8, 3.9, 3.10, 14.1_

- [ ] 4. Parse the root manifest deterministically
  - [ ] 4.1 Implement `parsePackageManifest`
    - Add the pure parser under `packages/core/src/scanner/`; validate root/section structure, collect sorted direct production and development entries, retain per-dependency invalid-value/name issues, count ignored optional/peer keys, detect workspaces, and leave input data unchanged.
    - Production wins duplicate production/development names and carries a warning with both declarations.
    - Add unit tests for missing/malformed/non-object JSON, invalid dependency sections, prod/dev kinds, duplicate warning, invalid values/names, code-unit order, optional/peer counts, array/object workspaces, and immutability.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10_

  - [ ] 4.2 Write property test for production/development duplicate handling
    - Add `packages/core/src/scanner/manifest-duplicates.pbt.test.ts`, at least 100 runs, with generated valid names, distinct ranges, section insertion orders, and unrelated entries.
    - **Property 2: Production wins duplicate declarations**
    - **Validates: Requirements 4.5, 10.5, 16.6**

- [ ] 5. Replace name-only lockfile resolution with direct selector resolution
  - [x] 5.1 Define lockfile selection and selector-aware contracts
    - Replace internal `Map<string, string>` assumptions with `SelectedLockfile`, `DirectLockfileResolver`, and `LockResolution`; the resolver accepts the full direct dependency identity (`name`, `range`, and `kind`), and compatibility wrappers remain only where they cannot return a wrong version.
    - Implement file-name-based precedence pnpm > npm > Yarn and deterministic multiple-lockfile warnings independent of map/list order.
    - Add selection tests for every subset/permutation and no-lockfile behavior.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.13, 5.14_

  - [x] 5.2 Implement modern pnpm root-importer resolution
    - Update `packages/core/src/lockfile/pnpm.ts` to parse `importers["."]`, require matching direct specifier, extract string/object versions, strip peer-context suffixes only after direct selection, and validate concrete satisfaction with official semver.
    - Keep only unambiguous legacy direct-map compatibility; never guess from packages/snapshots.
    - Add recorded/realistic fixtures and tests for prod/dev entries, scoped names, peer suffixes, duplicate snapshots, mismatch, absent entry, malformed importer, and legacy compatibility.
    - _Requirements: 5.5, 5.6, 5.11, 5.12, 16.13_

  - [x] 5.3 Implement package-lock v3 root-direct resolution
    - Update `packages/core/src/lockfile/npm.ts` to validate lockfile version/shape, confirm the root declaration, and read only the matching direct `packages["node_modules/<name>"]` entry.
    - Add fixtures/tests with scoped dependencies, multiple nested installed versions, mismatch, absent direct entry, malformed root package, and deterministic reordering.
    - _Requirements: 5.5, 5.7, 5.11, 5.12, 16.13_

  - [x] 5.4 Implement Yarn Classic selectors and Berry rejection
    - Update `packages/core/src/lockfile/yarn.ts` to preserve and match exact selectors in quoted/comma-grouped Classic entries and validate the selected concrete version.
    - Detect `__metadata:` and other explicit Berry markers before Classic parsing and return structured unsupported format.
    - Add fixtures/tests for grouped selectors, scoped names, duplicate versions, reordered entries, mismatch, absent selector, malformed Classic, and Berry rejection.
    - _Requirements: 5.5, 5.8, 5.9, 5.11, 5.12, 16.13_

  - [ ] 5.5 Write property test for deterministic collection and lockfile precedence
    - Add `packages/core/src/scanner/collection-precedence.pbt.test.ts`, at least 100 runs, generating manifest-map insertion orders and lockfile file-order permutations.
    - **Property 1: Deterministic collection and lockfile precedence**
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.7, 4.8, 4.10, 5.1, 5.2, 5.3, 5.4, 5.14, 16.5**

  - [ ] 5.6 Write property test that direct selectors never select duplicate installations
    - Add `packages/core/src/lockfile/direct-resolution.pbt.test.ts`, at least 100 runs, with generated pnpm snapshots, npm nested paths, and Yarn grouped selectors containing several versions of one name.
    - **Property 3: Selector-aware lock resolution never chooses a duplicate installation**
    - **Validates: Requirements 5.5, 5.6, 5.7, 5.8, 5.11, 5.14, 16.13**

- [ ] 6. Resolve only actual published versions
  - [x] 6.1 Implement dependency-spec classification and published fallback
    - Add scanner version-resolution modules that reject tags, npm aliases, Git/HTTP/local/workspace/link and unknown protocols before semver range evaluation.
    - For a lock miss, filter actual npm metadata version keys with official `semver.valid` and `semver.satisfies`, sort with `semver.compare`, and select the lowest actual match; use default prerelease semantics.
    - Reuse the metadata response for npm signals, and distinguish npm 404, retryable npm failure, invalid range, and no actual match.
    - Add fixture/unit tests for all protocol classes, wildcard/caret/tilde/hyphen/union ranges, prereleases, invalid metadata keys, exact-but-unpublished versions, no match, npm 404/5xx, and metadata call counts.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10_

  - [ ] 6.2 Write property test for lowest actual satisfying version
    - Add `packages/core/src/scanner/version-resolution.pbt.test.ts`, at least 100 runs, comparing generated metadata/ranges against the direct official-semver reference expression in the design.
    - **Property 4: Published fallback chooses the lowest actual satisfying version**
    - **Validates: Requirements 6.3, 6.4, 6.5, 6.6, 6.9**

  - [ ] 6.3 Write property test that unresolved specifications never reach sources
    - Add `packages/core/src/scanner/spec-isolation.pbt.test.ts`, at least 100 runs, with spies for every downstream source, classifier, and prescriber.
    - Generate invalid values, tags, aliases, protocols, invalid ranges, and empty satisfying sets; assert one terminal error and zero downstream calls.
    - **Property 5: Invalid and unsupported specifications never reach downstream sources**
    - **Validates: Requirements 4.6, 6.1, 6.2, 6.6, 16.8**

- [ ] 7. Add detailed source outcomes without silent absence
  - [ ] 7.1 Add AbortSignal-aware detailed npm operations
    - Extend npm metadata/latest fetchers with signal support and scanner-facing detailed outcomes while preserving `NpmNotFoundError` and existing compatibility exports.
    - Ensure the scanner can distinguish required npm 404, retryable operation failure, malformed metadata, and success without duplicate requests.
    - Add tests for cache interaction, cancellation, 404 non-retry, malformed payload, and retryable failures.
    - _Requirements: 6.7, 6.8, 7.1, 12.5_

  - [ ] 7.2 Add per-package detailed downloads bulk outcomes
    - Add a scanner-facing downloads batch API that returns authoritative zero/data versus per-name operational errors, uses one eligible unscoped bulk call per microbatch, retains supported scoped-name behavior, and accepts AbortSignal.
    - Add fixture tests for mixed names, zero downloads, partial/malformed responses, retry failure, cache, and cancellation.
    - _Requirements: 7.5, 8.1, 8.2, 8.9_

  - [ ] 7.3 Fix GitHub lifecycle absence semantics and detailed batching
    - Add a detailed GitHub GraphQL API returning `ok`, `not-found`, `unsupported`, or operational `error` per URL; cap each GraphQL request at 50 and pass AbortSignal.
    - Replace the nullable parser boundary so only authoritative not-found maps to `missing`; missing token, unsupported host, rate limit, timeout, transport, and GraphQL errors map to `unknown` with warnings/completeness.
    - Add regression tests proving the current null-to-missing false-DEAD path is removed, plus mixed batch, partial GraphQL error, no repository URL, unsupported host, tokenless, 50/51 records, cache, and cancellation cases.
    - _Requirements: 7.6, 8.1, 8.3, 8.4, 8.5, 8.6_

  - [ ] 7.4 Add detailed OSV querybatch and hydration outcomes
    - Extend OSV batch/hydration APIs to accept AbortSignal and preserve per-package success versus querybatch, response-slot, parse, and full-record hydration failures.
    - Keep authoritative successful empty lists distinct from operational failure and do not cache incomplete hydration as complete.
    - Add tests for grouped querybatch requests, empty success, malformed/missing result slots, one hydration failure, retry failure, cache behavior, and cancellation.
    - _Requirements: 7.7, 8.1, 8.7, 8.8, 8.9_

  - [ ] 7.5 Write property test for source degradation truthfulness
    - Add `packages/core/src/scanner/source-degradation.pbt.test.ts`, at least 100 runs, generating downloads, GitHub, and OSV SourceOutcome variants.
    - **Property 10: Operational degradation cannot become authoritative absence**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.5, 8.6, 8.7, 8.8, 8.9, 16.9**

- [ ] 8. Build the progressive scanner engine
  - [ ] 8.1 Add scheduler, completion queue, and summary reducer primitives
    - Add injected scheduler/timer interfaces, an abort-aware bounded work pool, async completion queue, exactly-once accounting guard, and pure summary reducer under `packages/core/src/scanner/`.
    - Add unit tests for queue close/error, first-arrival timer behavior, pool bounds, duplicate accounting rejection, and summary examples.
    - _Requirements: 7.3, 7.4, 7.9, 10.4, 10.8, 10.9, 10.10, 12.8_

  - [ ] 8.2 Implement the npm lane and aggregate-cache admission
    - Admit canonical dependencies through at most 8 npm package records. For a lock-resolved exact version, check `package-signals-v1` before npm; for a fallback version, fetch metadata, resolve the concrete version, then check the cache before npm latest or other sources. Reuse metadata and enqueue ready records immediately.
    - Skip all source acquisition on a complete lock-resolved aggregate hit; after fallback metadata resolution, skip npm latest and all downstream sources on a complete hit. Encode/store only complete authoritative aggregate records keyed by normalized `name@version`.
    - Add tests for 8/9 records, cache hit source bypass, cache miss, date codec, degraded no-complete-write, persistent warning preservation, and cancellation before admission.
    - _Requirements: 6.10, 7.1, 7.2, 11.4, 11.5, 11.6, 11.7, 12.8_

  - [ ] 8.3 Implement 50-or-25ms microbatch source coordination
    - Add the scanner coordinator that opens a batch on first ready record, flushes at 50 or the non-resetting default 25 ms deadline, flushes remaining work at end of input, and permits at most 2 source batches in flight by default.
    - Invoke detailed downloads bulk, GitHub groups, and OSV querybatch directly; do not call `fetchPackageSignalsBatch` or singleton aggregate wrappers.
    - Assemble each package's signals, warnings, and source completeness independently after group calls settle.
    - Add fake-scheduler tests for threshold, deadline not reset by arrivals, interval override, end flush, later batch progress, and in-flight batch bound.
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11_

  - [ ] 8.4 Implement bounded classification and prescription finalization
    - Capture one scan Evaluation_Time, share one e18e index/candidate fetcher, and finalize assembled packages with bounded concurrency.
    - Call existing `classify` and `prescribe` with the same time; combine source/prescription completeness.
    - On prescription throw/rejection, retain signals/verdict and produce the designed empty incomplete PrescriptionResult plus `prescription-failed`.
    - Add tests for ALIVE/DORMANT/eligible states, same object/instant propagation, prescriber completeness, throwing/rejecting prescriber, bounded finalization, and completion-order queueing.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_

  - [ ] 8.5 Implement source-neutral `scanLoadedRepository`
    - Compose manifest issues, root-only workspace warning, lockfile selection/failure fan-out, version/source/finalization paths, exactly-once accounting, and generator-return summary over injected dependencies.
    - Ensure malformed/missing root manifest throws scan-level, while each collected dependency otherwise receives one terminal event on normal completion.
    - Add integration tests for manifest issue plus valid siblings, malformed lockfile fan-out, Yarn Berry fan-out, multiple lockfile warning, workspace marker with no nested reads, mixed terminal outcomes, and summary counts.
    - _Requirements: 1.5, 1.6, 4.1, 5.9, 5.10, 10.1, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 13.1, 13.2, 17.3_

  - [ ] 8.6 Implement public `scanRepository` composition and cleanup
    - Normalize ScanInput, select local or remote loader, build default source/cache/prescriber dependencies, link caller cancellation, delegate to `scanLoadedRepository`, and return an `AsyncGenerator`-compatible wrapper whose `return()` and `throw()` abort the internal controller before delegating; the underlying generator still cleans timers/listeners in `finally`.
    - Keep token injection explicit; never read environment or expose token data. Permit memory-only cache when no persistent adapter is supplied.
    - Add tests for local/GitHub dispatch, token forwarding only to GitHub, pre-aborted zero work, mid-scan abort, manual generator `return()`, no post-cancel yields, and no environment/log/cache secret access.
    - _Requirements: 1.1, 3.10, 11.9, 12.1, 12.2, 12.3, 12.4, 13.1, 14.1, 14.2, 14.4, 15.5_

  - [ ] 8.7 Write property test for source concurrency and batch bounds
    - Add `packages/core/src/scanner/batch-bounds.pbt.test.ts`, at least 100 runs, with generated counts, arrivals, supported URLs, scoped/unscoped names, and configured lower limits.
    - **Property 6: Source concurrency and batch bounds**
    - **Validates: Requirements 7.1, 7.3, 7.5, 7.6, 7.7, 7.11, 16.4**

  - [ ] 8.8 Write property test for progressive emission
    - Add `packages/core/src/scanner/progressive-emission.pbt.test.ts`, at least 100 runs, with controlled npm/source/prescription completion schedules and a non-resetting fake flush clock.
    - **Property 7: Slower package never prevents earlier-ready package emission**
    - **Validates: Requirements 7.2, 7.3, 7.9, 7.10, 10.6, 16.3**

  - [ ] 8.9 Write property test for exactly-once terminal accounting
    - Add `packages/core/src/scanner/terminal-accounting.pbt.test.ts`, at least 100 runs, generating prod/dev duplicates, success/error branches, and completion permutations.
    - **Property 8: Exactly one terminal event per direct dependency**
    - **Validates: Requirements 10.4, 10.5, 10.9, 16.2**

  - [ ] 8.10 Write property test for one evaluation time and classifier agreement
    - Add `packages/core/src/scanner/evaluation-time.pbt.test.ts`, at least 100 runs, with generated signals and classifier/prescriber clock spies.
    - **Property 9: One evaluation time and classifier agreement**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.8, 16.7**

  - [ ] 8.11 Write property test that cancellation stops scheduling
    - Add `packages/core/src/scanner/cancellation.pbt.test.ts`, at least 100 runs, generating cancellation boundaries across loader, npm, timer, source, cache, finalizer, and yield stages, including consumer `return()`.
    - **Property 11: Cancellation stops new scheduling**
    - **Validates: Requirements 2.7, 3.10, 12.2, 12.3, 12.4, 12.7, 12.8, 16.10**

  - [ ] 8.12 Write property test for order-independent summaries
    - Add `packages/core/src/scanner/summary.pbt.test.ts`, at least 100 runs, permuting fixed sets of result/error events and comparing the pure reducer output.
    - **Property 14: Summary accounting is order-independent**
    - **Validates: Requirements 10.8, 10.9, 10.10**

- [ ] 9. Add offline end-to-end coverage and exports
  - [ ] 9.1 Create fixture repositories and run an offline end-to-end scan
    - Add `fixtures/repos/root-mixed/`, `pnpm-modern/`, `yarn-classic/`, `yarn-berry-unsupported/`, `multiple-lockfiles/`, and `no-lockfile/` with the cases listed in the design.
    - Add recorded scanner source fixtures and fixture-backed adapters; disable live `fetch` and environment reads in the end-to-end test.
    - Scan at least one fixture through `scanLoadedRepository` and one through the local `scanRepository` path; assert exact versions, ignored counts, root-only workspace warning, progressive order, all lifecycle/prescription payloads represented by fixtures, degradation, exactly-once events, and returned summary.
    - _Requirements: 1.5, 1.6, 8.10, 10.4, 10.8, 11.11, 16.12, 16.13, 17.3, 17.4_

  - [ ] 9.2 Export scanner APIs and keep test generators out of dist
    - Add scanner exports to `packages/core/src/index.ts`; verify `scanRepository`, `scanLoadedRepository`, `parsePackageManifest`, wire helpers, and public types import from the package root.
    - Update `packages/core/tsconfig.json` exclusions only as needed so scanner arbitraries and `*.pbt.test.ts` files remain absent from declaration/build output.
    - Verify `.env.example` remains the authoritative placeholder-only list for `DATABASE_URL` and `GITHUB_TOKEN`; do not add or log secrets.
    - Add package-root import and built-output tests, then run core test/typecheck/build and web typecheck/build.
    - _Requirements: 13.1, 13.3, 13.4, 13.8, 14.3, 14.5, 17.1, 17.2_

## Notes

- Tasks 1.4, 2.3, 4.2, 5.5, 5.6, 6.2, 6.3, 7.5, and 8.7 through 8.12 are required property-test tasks. None is optional.
- Every property test starts with `// Feature: scanner, Property {number}: {title}` and configures at least 100 runs.
- The detailed source APIs must preserve authoritative absence versus operational failure. Compatibility wrappers may retain old return shapes for existing callers, but the scanner may not consume those lossy wrappers.
- Aggregate signal cache writes require complete npm/downloads/GitHub/OSV acquisition. Cache operational warnings do not falsify signal completeness.
- Root-only behavior is final for this spec: `workspaces` and `pnpm-workspace.yaml` produce `workspace-deferred`; no task follows workspace paths.
- `apps/web` changes stop at Prisma schema/client/cache adapter and production configuration enforcement. Do not add routes, pages, SSE, or scan-result UI.
- Local and remote loaders read data only. They do not execute package scripts, install dependencies, or invoke tests.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1", "3.1", "4.1", "5.1"] },
    { "id": 2, "tasks": ["1.4", "1.5", "2.2", "3.2", "3.3", "5.2", "5.3", "5.4"] },
    { "id": 3, "tasks": ["2.3", "3.4", "5.5", "5.6", "6.1"] },
    { "id": 4, "tasks": ["6.2", "7.1", "7.2", "7.3", "7.4", "8.1"] },
    { "id": 5, "tasks": ["8.2"] },
    { "id": 6, "tasks": ["8.3"] },
    { "id": 7, "tasks": ["7.5", "8.4", "8.7"] },
    { "id": 8, "tasks": ["8.5", "8.10", "8.12"] },
    { "id": 9, "tasks": ["4.2", "6.3", "8.6", "8.8", "8.9"] },
    { "id": 10, "tasks": ["8.11", "9.1"] },
    { "id": 11, "tasks": ["9.2"] }
  ]
}
```
