# Implementation Plan: Prescriber

## Overview

Build the prescriber bottom-up in `packages/core`: first the small utilities (SemVer, bounded concurrency, non-retryable errors), then the data prerequisites (fixed versions and full OSV records, typed npm 404s, the e18e index in `PackageSignals.e18e`), then the pure planner, the async resolver, the pure assembler, and the `prescribe` entry point. Property tests sit next to the code they check and are required, not optional: each one implements one correctness property from `design.md` with fast-check and at least 100 runs. Unit and fixture tests are part of the implementation task that introduces the code. Commit after each completed task (project convention). No dependency is added or changed.

Run tests with `pnpm --filter @revenant/core test` and types with `pnpm --filter @revenant/core typecheck`. Every task ends with both passing.

## Tasks

- [x] 1. Utilities: SemVer, bounded concurrency, non-retryable errors
  - [x] 1.1 Implement `packages/core/src/utils/semver.ts`
    - `parseSemver` (strict SemVer 2.0.0 using the semver.org regular expression; reject a leading `v`, leading zeros, and numeric parts above `Number.MAX_SAFE_INTEGER`), `formatSemver`, `compareSemver` (SemVer 2.0.0 §11, build metadata ignored)
    - Write `utils/semver.test.ts`: the semver.org precedence chain `1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0`, and rejection of `v1.2.3`, `1.2`, `01.2.3`, `1.2.3-01`, `""`
    - _Requirements: 12.1, 12.2, 12.3, 12.5_

  - [x] 1.2 Write property test for SemVer round trip
    - Create `utils/semver.arbitraries.ts` with `semverArb` and `semverStringArb` (test-only)
    - Test file `utils/semver-roundtrip.pbt.test.ts`, tag `// Feature: prescriber, Property 14: SemVer round trip`, at least 100 runs
    - **Property 14: SemVer round trip**
    - **Validates: Requirements 12.1, 12.3, 12.4**

  - [x] 1.3 Write property test for SemVer precedence laws
    - Test file `utils/semver-order.pbt.test.ts`, at least 100 runs
    - Reflexivity, antisymmetry, transitivity, build-insensitivity, prerelease lower than release
    - **Property 15: SemVer precedence is a total order that ignores build metadata**
    - **Validates: Requirements 12.5**

  - [x] 1.4 Implement `packages/core/src/utils/concurrency.ts`
    - `mapWithConcurrency(items, limit, fn)`: at most `limit` calls in flight, results in input order, rejects with the first error from `fn`
    - _Requirements: 5.11, 9.4_

  - [x] 1.5 Add `shouldRetry` to `packages/core/src/utils/retry.ts`
    - When `shouldRetry(error)` is false, rethrow the original error immediately (not wrapped in `RetryError`); default keeps today's behavior
    - Write `utils/retry.test.ts`: one attempt and same error instance when `shouldRetry` returns false; three attempts and `RetryError` by default (use small `initialDelayMs` or fake timers)
    - _Requirements: 5.12_

  - [x] 1.6 Write property test for bounded concurrency
    - Test file `utils/concurrency.pbt.test.ts`, at least 100 runs; generate item counts, limits 1 to 16, and per-item delays; track the in-flight maximum
    - **Property 16: Bounded concurrency preserves order**
    - **Validates: Requirements 5.11, 9.4**

- [x] 2. Fixed versions and full OSV records (extends blueprint section 3)
  - [x] 2.1 Extend `packages/core/scripts/record-fixtures.ts` and record the new fixtures
    - Add subcommands: `osv-vuln <id>` (GET `/v1/vulns/{id}`), `osv-batch <name> <version>` (POST `/v1/querybatch`), `npm-status <name>` (status and body of the registry response), `deprecations <pkg@version>...` (deprecation message per version), and `e18e-subset <name>...` (copy mappings and their replacement entries verbatim from the installed manifests)
    - Record `fixtures/request@2.88.2.json` with the existing `<name> <version>` command (used by task 4.4), and record `fixtures/osv/GHSA-35jh-r3h4-6jhm.json`, `fixtures/osv/querybatch-lodash@4.17.20.json`, `fixtures/npm/not-found-day.js.json`, `fixtures/npm/deprecation-messages.json` (the ten packages in the design research table, each with its expected names), and `fixtures/e18e/manifests-subset.json` (`request`, `node-fetch`, `moment`, `read-pkg`, `portal-vue`, `bcrypt`, `object-assign`, `left-pad`, `es6-shim`, `is-number`)
    - _Requirements: 4.1, 5.9, 8.2, 9.1, 2.3_

  - [x] 2.2 Add `fixedVersion` and scope `hasFix` to the package in the OSV parser
    - Add `fixedVersion: string | null` to the vulnerability shape in `packages/core/src/types.ts`
    - Change `parseOSVVulnerabilities(vulns, packageName, resolvedVersion)` in `sources/osv/parser.ts`: filter `affected` to the npm package, compute `hasFix` from that subset, compute `fixedVersion` as the lowest parseable `fixed` greater than the resolved version
    - Update the caller in `sources/index.ts`; update `classifier/arbitraries.ts` (`vulnArb` gets `fixedVersion`, non-null only when `hasFix` is true) and the vulnerability literals in `classifier/index.test.ts` and `classifier/score-range.pbt.test.ts`
    - Update `sources/osv/parser.test.ts` to the new signature and add fixture cases with `GHSA-35jh-r3h4-6jhm`: `lodash@4.17.20` gives `4.17.21`; `lodash.template@4.5.0` gives `hasFix: false`, `fixedVersion: null`; `lodash@4.17.21` gives `fixedVersion: null`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_

  - [x] 2.3 Write property test for OSV fixed-version selection
    - Test file `sources/osv/fixed-version.pbt.test.ts`, at least 100 runs; compare against a naive reference that filters and sorts with `compareSemver`
    - **Property 13: OSV fixed version matches a reference model**
    - **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**

  - [x] 2.4 Fetch full OSV records after querybatch
    - Add `fetchOSVVulnerabilityById(id)` to `sources/osv/fetcher.ts` (GET `/v1/vulns/{id}` via `fetchWithRetry`, `MemoryCache` key `osv:vuln:<id>`, 24-hour TTL)
    - Hydrate distinct IDs in `fetchOSVVulnerabilitiesBatch` with `mapWithConcurrency(ids, 8, …)`; keep the stub and `console.warn` the ID on failure; keep batch order
    - Write `sources/osv/fetcher.test.ts` with stubbed `fetch` and the recorded fixtures: one request per distinct ID, no requests on a cached second call, stub kept when one ID fails, order preserved
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_

- [x] 3. Typed npm not-found errors
  - [x] 3.1 Add `NpmNotFoundError` to `packages/core/src/sources/npm/fetcher.ts`
    - Throw it on HTTP 404 from `fetchNpmMetadata` and `fetchNpmLatest`; pass `shouldRetry: (e) => !(e instanceof NpmNotFoundError)`; do not cache not-found responses
    - Write `sources/npm/fetcher.test.ts` using `fixtures/npm/not-found-day.js.json`: one `fetch` call and `NpmNotFoundError` with `packageName: 'day.js'`; a 500 still retries
    - _Requirements: 5.9_

- [x] 4. e18e source and `PackageSignals.e18e`
  - [x] 4.1 Implement `packages/core/src/sources/e18e/parser.ts`
    - `buildE18eIndex` (manifest order preferred, native, micro-utilities; first manifest wins per name; per-manifest ID resolution; skip dangling IDs and unknown types; URLs via `resolveDocUrl` from `module-replacements/dist/util.js`), `lookupE18e`, `getE18eMapping`, `isValidNpmName`
    - Write `sources/e18e/parser.test.ts` with `fixtures/e18e/manifests-subset.json`: URL resolution for `mdn`, `node`, `e18e`, string, and absent; `read-pkg` has `node:fs` with `https://nodejs.org/api/fs.html`; `bcrypt` keeps the Bun string URL; `isValidNpmName` accepts `@npmcli/fs` and `day.js` (valid syntax, even though it is not on npm) and rejects `Teleport`, `node:fs`, `.hidden`, `_private`, and a 215-character name
    - _Requirements: 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9_

  - [x] 4.2 Implement `packages/core/src/sources/e18e/fetcher.ts`
    - `loadE18eIndex()` imports `preferredReplacements`, `nativeReplacements`, `microUtilsReplacements` from `module-replacements`, builds the index once, and returns the memoized index
    - Write `sources/e18e/fetcher.test.ts` against the real installed manifests: mapping counts 473, 320, 150; `request` gives `{ kind: 'preferred', replacements: ['fetch', 'ofetch', 'ky'] }`; `object-assign` gives `{ kind: 'native', replacements: ['Object.assign'] }` with the MDN URL; `is-number` gives `{ kind: 'micro', replacements: ['snippet::is-number'] }` with example `typeof value === "number"`; two calls return the same object
    - _Requirements: 2.1, 2.2, 2.3_

  - [x] 4.3 Write property test for e18e index lookup
    - Create `sources/e18e/arbitraries.ts` with `rawManifestsArb` (colliding names and IDs across manifests with different contents, dangling IDs, unknown types, `node:` and uppercase modules, every URL form)
    - Test file `sources/e18e/index-lookup.pbt.test.ts`, at least 100 runs
    - **Property 11: e18e index lookup resolves within the owning manifest**
    - **Validates: Requirements 2.3, 2.4, 2.5, 2.6, 2.7, 2.8**

  - [x] 4.4 Populate `e18e` in `fetchPackageSignals`
    - In `sources/index.ts`, set `e18e: lookupE18e(loadE18eIndex(), packageName)`; export `loadE18eIndex`, `lookupE18e`, and `getE18eMapping` from `sources/index.ts`
    - Write `sources/index.test.ts` with stubbed `fetch` (recorded npm, downloads, and OSV fixtures): `fetchPackageSignals('request', '2.88.2')` returns the real e18e lookup for `request`
    - _Requirements: 2.10, 13.2_

- [x] 5. Prescription types and deprecation parser
  - [x] 5.1 Add prescription types to `packages/core/src/types.ts`
    - `E18ePrescriptionSource`, `NpmCandidateSource`, `PrescriptionSource`, `EngineConstraint`, the six prescription interfaces, the `Prescription` union, `RejectedCandidate`, `PrescriptionResult`, exactly as in the design Data Models section
    - _Requirements: 13.1_

  - [x] 5.2 Implement `packages/core/src/prescriber/deprecation-parser.ts`
    - `DEPRECATION_PHRASES`, `DEPRECATION_STOPWORDS`, `MAX_MESSAGE_CANDIDATES = 3`, `parseDeprecationMessage(message, ownName)` following the design algorithm (phrase scan, negation and URL skip, unwrap, punctuation and version strip, validity, self and stopword exclusion, list continuation, de-duplication, cap)
    - Write `prescriber/deprecation-parser.test.ts`: every row of `fixtures/npm/deprecation-messages.json`; `do not use foo` and `never use foo` give `[]`; `moved to https://github.com/a/b` and `moved to www.example.com` give `[]`; `use a, b or c` gives `['a', 'b', 'c']`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12_

  - [x] 5.3 Write property test for deprecation parser output invariants
    - Test file `prescriber/deprecation-invariants.pbt.test.ts`, at least 100 runs; generators mix arbitrary strings with messages that put the own name (any case, quoted, versioned, punctuated) after every phrase
    - **Property 8: Deprecation parser output invariants**
    - **Validates: Requirements 4.5, 4.6, 4.7, 4.11, 4.12**

  - [x] 5.4 Write property test for deprecation parser recall
    - Test file `prescriber/deprecation-embedded.pbt.test.ts`, at least 100 runs; filler text from a word list with no phrases, negations, or URLs
    - **Property 9: Deprecation parser finds an embedded name**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**

- [x] 6. Candidate planner
  - [x] 6.1 Implement `packages/core/src/prescriber/plan.ts`
    - `ELIGIBLE_STATES`, `NpmCandidate`, `PrescriptionPlan`, `planPrescriptions(signals, now, index)`: classify, upgrade for DYING, e18e entry translation by type with docs URL fallback and source tags, deprecation-message candidates, de-duplication keeping the first source, reason text per the design table
    - Write `prescriber/plan.test.ts` with the real index: `request` gives native `fetch` and candidates `ofetch`, `ky` with docs URL `https://e18e.dev/docs/replacements/fetch`; `portal-vue` gives native `Teleport`; `es6-shim` gives a removal; DYING `lodash@4.17.20` with `fixedVersion: '4.17.21'` gives `upgrade` to `4.17.21`; an ALIVE package gives an empty plan
    - _Requirements: 1.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.13, 4.14, 10.1, 10.2, 10.3, 10.4, 13.3_

  - [x] 6.2 Create subject generators in `packages/core/src/prescriber/arbitraries.ts`
    - `NAME_POOL`, `subjectArb` (name drawn from mapped names most of the time, deprecation messages from phrase templates over `NAME_POOL`), `eligibleSubjectArb`, `healthySubjectArb`, and a vulnerability generator mixing parseable, unparseable, and null `fixedVersion`; reuse `classifier/arbitraries.ts`, `utils/semver.arbitraries.ts`, and `sources/e18e/arbitraries.ts`
    - _Requirements: 1.1, 1.2, 3.1, 10.1_

  - [x] 6.3 Write property test for e18e entry translation
    - Test file `prescriber/e18e-translation.pbt.test.ts`, at least 100 runs
    - **Property 10: e18e entries translate by entry type**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.13, 4.14**

  - [x] 6.4 Write property test for the upgrade prescription
    - Test file `prescriber/upgrade.pbt.test.ts`, at least 100 runs; assert on the plan (placement first in the final list is covered by the kind-order property in task 7.8)
    - **Property 12: Upgrade prescription**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4**

- [x] 7. Resolver, assembler, candidate fetcher, and `prescribe`
  - [x] 7.1 Implement `packages/core/src/prescriber/resolve.ts`
    - `CandidateLookup`, `CandidateFetcher`, `CandidateOutcome`, `resolveCandidates(candidates, fetcher, now)`: no call for an empty list, one `lookup` call otherwise, thrown or rejected calls and missing keys become `lookup-failed`, found candidates classified with the given `now`, outcomes in candidate order
    - Write `prescriber/resolve.test.ts`: empty list makes no call; throw, reject, missing key, and `error` all give `lookup-failed`; `found` gives the classifier verdict
    - _Requirements: 5.1, 5.2, 5.5, 11.2, 11.5_

  - [x] 7.2 Implement `packages/core/src/prescriber/assemble.ts`
    - `KIND_ORDER`, `compareNpmPrescriptions`, `assemblePrescriptions(plan, outcomes)`: dead and ZOMBIE rejection with detail, `not-on-npm` and `lookup-failed` rejections, npm ranking (score, downloads with null last, code-unit name), kind grouping with a stable sort, fork fallback with the right cause and message, `complete` flag
    - Write `prescriber/assemble.test.ts`: tie-break examples (equal scores; equal scores and downloads; null downloads), fork `none-found` and `lookup-failed` texts, fork reason names the package and the fork-and-patch steps, an upgrade plan puts the upgrade first
    - _Requirements: 5.3, 5.4, 5.6, 5.7, 5.8, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 7.4_

  - [x] 7.3 Implement `packages/core/src/prescriber/npm-candidate-fetcher.ts`
    - `createNpmCandidateFetcher(options)`: per name, `fetchNpmMetadata` then `fetchPackageSignals(name, latest, options)` inside `mapWithConcurrency(names, options.concurrency ?? 8, …)`; `NpmNotFoundError` gives `not-found`; missing `latest` and other errors give `error`; never throws
    - Write `prescriber/npm-candidate-fetcher.test.ts` with stubbed `fetch` and fixtures: a found package (`fixtures/lodash@4.17.21.json`) is classified at its `latest` version; `day.js` gives `not-found`; a 500 gives `error`; at most 8 lookups in flight
    - _Requirements: 5.9, 5.10, 5.11_

  - [x] 7.4 Implement `prescribe` and the public exports
    - `packages/core/src/prescriber/index.ts`: `PrescribeDeps`, `prescribe(signals, now, deps)` running plan, resolve (only when there are candidates), and assemble; re-export the stage functions and `createNpmCandidateFetcher`
    - Add `export * from './prescriber/index.js';` to `packages/core/src/index.ts`
    - Write `prescriber/index.test.ts` with the real index and fake fetchers: `moment` rejects `day.js` as `not-on-npm` and keeps `date-fns` and `luxon`; all candidates DEAD gives `fork` with `No known replacement yet`; a throwing fetcher gives `fork` with cause `lookup-failed` and `complete: false`; imports from the package root resolve
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 11.2, 11.5, 13.2_

  - [x] 7.5 Add fetcher scenario generators to `packages/core/src/prescriber/arbitraries.ts`
    - `fetcherScenarioArb` (per `NAME_POOL` name: `found` biased toward deprecated and archived signals, `not-found`, `error`, or missing; mode `map`, `throw`, or `reject`) and `fakeFetcher(scenario)` that records calls
    - _Requirements: 5.1, 5.3, 5.5_

  - [x] 7.6 Write property test: never suggest a DEAD or ZOMBIE candidate
    - Test file `prescriber/never-dead.pbt.test.ts`, at least 100 runs
    - **Property 1: No DEAD or ZOMBIE suggestion**
    - **Validates: Requirements 5.3, 5.8**

  - [x] 7.7 Write property test for npm ranking
    - Test file `prescriber/ranking.pbt.test.ts`, at least 100 runs; generator forces score and download ties
    - **Property 2: npm ranking is a strict total order**
    - **Validates: Requirements 6.3, 6.4, 6.5, 6.6**

  - [x] 7.8 Write property test for kind order
    - Test file `prescriber/kind-order.pbt.test.ts`, at least 100 runs
    - **Property 3: Prescriptions are grouped by kind in the fixed order**
    - **Validates: Requirements 6.1, 6.2**

  - [x] 7.9 Write property test for determinism and purity
    - Test file `prescriber/determinism.pbt.test.ts`, at least 100 runs; snapshot inputs with `structuredClone`, stub `Date.now` and `globalThis.fetch` to throw during the calls, restore afterwards
    - **Property 4: Determinism and purity**
    - **Validates: Requirements 1.4, 11.1, 11.3, 11.4**

  - [x] 7.10 Write property test: healthy packages get no prescriptions
    - Test file `prescriber/healthy.pbt.test.ts`, at least 100 runs
    - **Property 5: Healthy packages get no prescriptions and no lookups**
    - **Validates: Requirements 1.2, 1.3**

  - [x] 7.11 Write property test: eligible packages always get a prescription
    - Test file `prescriber/eligible.pbt.test.ts`, at least 100 runs
    - **Property 6: Eligible packages always get a prescription**
    - **Validates: Requirements 1.1, 7.1, 7.2, 7.4, 13.3**

  - [x] 7.12 Write property test for candidate accounting
    - Test file `prescriber/accounting.pbt.test.ts`, at least 100 runs
    - **Property 7: Every candidate is accounted for exactly once**
    - **Validates: Requirements 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 11.2, 11.5**

- [ ] 8. Optional extras
  - [ ]* 8.1 Add `packages/core/examples/prescribe-package.ts`
    - Script that takes `<name> <version>`, fetches signals, and prints `prescribe` output with the default fetcher, mirroring `examples/fetch-signals.ts`
    - _Requirements: 13.2_

## Notes

- Property tests (1.2, 1.3, 1.6, 2.3, 4.3, 5.3, 5.4, 6.3, 6.4, 7.6 to 7.12) are required. They implement the blueprint section 5 guarantees and the decisions in `requirements.md`. Only 8.1 is optional.
- Each property test uses fast-check with at least 100 runs and starts with `// Feature: prescriber, Property {n}: {title}`.
- Task 2.1 needs network access once, to record fixtures. Every test runs offline.
- Task 2.2 changes `hasFix` semantics and task 2.4 makes real OSV data reach the classifier. Expect some existing scan results to change from DYING to ALIVE or DORMANT (see decisions D1a and D2 in `requirements.md`).
- After approval, update blueprint section 3 in `.kiro/steering/blueprint.md` to include `fixedVersion` on vulnerabilities.
- If `next build` in `apps/web` fails to parse the import attributes inside `module-replacements`, change only `sources/e18e/fetcher.ts` to load the manifests with `createRequire` (see the design's "Loading the manifests" decision).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.4", "1.5", "2.1"] },
    { "id": 1, "tasks": ["1.2", "1.6", "2.2", "2.4", "3.1", "4.1"] },
    { "id": 2, "tasks": ["1.3", "2.3", "4.2", "4.3", "5.1", "5.2"] },
    { "id": 3, "tasks": ["4.4", "5.3", "5.4", "6.1"] },
    { "id": 4, "tasks": ["6.2", "7.1"] },
    { "id": 5, "tasks": ["6.3", "6.4", "7.2", "7.3", "7.5"] },
    { "id": 6, "tasks": ["7.4"] },
    { "id": 7, "tasks": ["7.6", "7.7", "7.8", "7.9", "7.10", "7.11", "7.12", "8.1"] }
  ]
}
```
