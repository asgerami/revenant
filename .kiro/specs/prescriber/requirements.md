# Requirements Document

## Introduction

The prescriber implements blueprint section 5 in `packages/core/src/prescriber/`. For every package the classifier marks DEAD, ZOMBIE, or DYING, the prescriber produces an ordered list of prescriptions: what to move to, or what to do, instead of the dead package. Prescriptions come from four places:

1. The e18e `module-replacements` dataset (version 3.4.0, already a dependency of `packages/core`), using its `preferred`, `native`, and `micro-utilities` manifests.
2. The npm deprecation message of the package ("use X", "moved to X", "renamed to X", "replaced by X").
3. OSV vulnerability data, for DYING packages whose vulnerabilities have a fixed version ("upgrade to X.Y.Z").
4. A fallback ("No known replacement yet", plus the fork-and-patch path) when nothing else applies.

Every npm package that the prescriber suggests is first looked up on npm and classified. A candidate that does not exist on npm, or that is itself DEAD or ZOMBIE, is never suggested.

This spec also covers two prerequisites the prescriber cannot work without: populating `PackageSignals.e18e` (currently always `null` in `packages/core/src/sources/index.ts`) and giving each vulnerability a fixed version.

### Dataset facts this spec relies on (verified against module-replacements 3.4.0)

- Each manifest has a `mappings` table (npm package name to `{ type: "module", moduleName, replacements: string[], url? }`) and a `replacements` table keyed by replacement ID. Mapping counts: preferred 473, native 320, micro-utilities 150. Every mapping ID resolves in its own manifest, and no package name appears in more than one manifest's mappings.
- Replacement IDs are only unique within one manifest. The same ID (for example `fetch`) can exist in several manifests, so IDs must be resolved in the manifest the mapping came from.
- Replacement entry types are `documented` (an npm package in `replacementModule`), `native` (a platform API with a `url`), `removal` (no replacement needed, with a `description`), and `simple` (micro-utilities only, a `description` and an `example` snippet).
- A preferred mapping can mix entry types. `request` maps to `fetch` (native), `ofetch` and `ky` (documented).
- A `url` is either a descriptor `{ type: "mdn" | "node" | "e18e", id }` or an absolute URL string. Nine preferred entries use plain strings (Bun and Deno docs).
- Two `documented` entries are not npm package names: `node:fs` (a Node built-in, mapped from `read-pkg`) and `Teleport` (a Vue built-in, mapped from `portal-vue`).
- At least one `documented` entry names a package that does not exist on npm: `moment` lists `day.js`, and `https://registry.npmjs.org/day.js` returns HTTP 404 (the real package is `dayjs`).

### Decisions for review

Each decision below is a choice made in this spec. The requirement that implements it is listed so a reviewer can change one decision without hunting for its effects.

- **D1. Fixed versions on vulnerabilities (extends blueprint section 3).** Blueprint section 3 defines a vulnerability as `{ id, severity, hasFix }`. "Upgrade to X.Y.Z" needs the version, so each vulnerability gains `fixedVersion: string | null`: the lowest `ranges[].events[].fixed` value in the OSV record, for this package, that is greater than the resolved version. The blueprint section 3 type must be updated to match. Implemented by Requirement 8.
- **D1a. `hasFix` is scoped to the package (behavior change).** One OSV record can cover several packages. `GHSA-35jh-r3h4-6jhm` lists `lodash` and `lodash-es` (fixed in 4.17.21) and `lodash.template` (only `last_affected: 4.5.0`, no fix). Today `hasFix` is true if any `affected` entry has a `fixed` event, so `lodash.template` is reported as fixable when it is not, and the classifier misses a DYING package. This spec computes `hasFix` only from `affected` entries for the same package name in the `npm` ecosystem. As a result `hasFix` is true whenever `fixedVersion` is non-null. Implemented by Requirement 8.
- **D2. OSV records must be fetched in full (gap found while writing this spec).** `fetchPackageSignals` uses `POST /v1/querybatch`, and the OSV documentation states that querybatch returns only vulnerability IDs and `modified` timestamps. Today every vulnerability in a scan therefore has `hasFix: false` and `severity: "UNKNOWN"`, and `fixedVersion` could never be filled in. This spec adds a step that fetches each full record from `GET https://api.osv.dev/v1/vulns/{id}`. Side effect: once real `hasFix` values flow through, some packages that the classifier marks DYING today (any unfixed vulnerability) will be marked ALIVE or DORMANT instead. That is the classifier working as designed on correct data. Implemented by Requirement 9.
- **D3. Pure planning, injected lookups.** Prescribing is split into a pure planning step (signals, `now`, and the e18e index in; the list of candidates and direct prescriptions out), an async resolution step that looks up and classifies npm candidates through an injected Candidate_Fetcher, and a pure assembly step that filters, ranks, and orders. `now: Date` is always passed in. Implemented by Requirements 5, 11.
- **D4. Ordering.** Prescriptions are grouped by kind in this fixed order: upgrade, removal, native, snippet, npm, fork. Dependency-free fixes (removal, native, snippet) come before npm packages because they remove the dependency instead of swapping it for another one that can die. Within removal, native, and snippet, e18e's own order is kept. npm candidates are ranked by classifier score descending, then weekly downloads descending (unknown downloads last), then package name ascending by UTF-16 code unit, which gives a total, deterministic order. The alternative (npm candidates first) is a one-line change in the assembler. Implemented by Requirement 6.
- **D5. Network errors are not "not found".** A confirmed HTTP 404 from the npm registry rejects the candidate as `not-on-npm`. Any other failure (timeout, 5xx, malformed response) rejects it as `lookup-failed`: the candidate is not suggested, because the prescriber cannot prove it is not DEAD, and the result is flagged incomplete. If lookup failures are the only reason nothing was found, the fallback says the candidates could not be checked rather than "No known replacement yet". Implemented by Requirements 5, 7.
- **D6. Non-npm `documented` entries.** A `documented` entry whose `replacementModule` starts with `node:` (for example `node:fs`), or is not a valid npm package name (for example `Teleport`), becomes a native prescription. Neither can be looked up on npm, and e18e lists them on purpose. Implemented by Requirement 3.
- **D7. Bounded message candidates.** At most 3 npm names are taken from one deprecation message, in order of appearance, to cap lookups per package. Implemented by Requirement 4.

## Glossary

- **Prescriber**: The public entry point `prescribe(signals, now, deps)` in `packages/core/src/prescriber/index.ts`. Runs the Candidate_Planner, the Candidate_Resolver, and the Prescription_Assembler in sequence.
- **Candidate_Planner**: The pure function in `packages/core/src/prescriber/` that turns signals, `now`, and the E18e_Index into a Prescription_Plan.
- **Candidate_Resolver**: The async function in `packages/core/src/prescriber/` that looks up every npm candidate through the Candidate_Fetcher and classifies each one found.
- **Prescription_Assembler**: The pure function in `packages/core/src/prescriber/` that combines a Prescription_Plan with candidate outcomes into a Prescription_Result.
- **Deprecation_Parser**: The pure function in `packages/core/src/prescriber/` that extracts npm package names from a deprecation message.
- **E18e_Loader**: The module in `packages/core/src/sources/e18e/fetcher.ts` that loads the three installed e18e manifests.
- **E18e_Parser**: The pure module in `packages/core/src/sources/e18e/parser.ts` that turns raw manifests into an E18e_Index and answers lookups.
- **E18e_Index**: The normalized, read-only form of the three manifests: for each manifest, mappings by package name and replacement entries by ID, with documentation URLs already resolved.
- **Candidate_Fetcher**: An injected object with one async method that takes a list of npm package names and returns, per name, a Candidate_Lookup. The default implementation uses the npm, downloads, GitHub, and OSV sources.
- **Candidate_Lookup**: The result of looking up one name: `found` (with the candidate's PackageSignals for its latest version), `not-found` (the registry returned HTTP 404), or `error` (any other failure).
- **Npm_Fetcher**: The existing npm registry fetcher in `packages/core/src/sources/npm/fetcher.ts`.
- **OSV_Fetcher**: The existing OSV fetcher in `packages/core/src/sources/osv/fetcher.ts`.
- **OSV_Parser**: The existing OSV parser in `packages/core/src/sources/osv/parser.ts`.
- **Retry_Util**: The existing `fetchWithRetry` in `packages/core/src/utils/retry.ts`.
- **Semver_Util**: A new dependency-free module in `packages/core/src/utils/semver.ts` that parses, prints, and compares SemVer 2.0.0 versions.
- **Signals_Aggregator**: The existing `fetchPackageSignals` in `packages/core/src/sources/index.ts`.
- **Classifier**: The existing `classify(signals, now)` in `packages/core/src/classifier/index.ts`.
- **Eligible_Package**: A package whose Classifier state is DEAD, ZOMBIE, or DYING.
- **Npm_Candidate**: A package name proposed as a replacement that must be looked up on npm before it can be suggested. Sources: `documented` e18e entries with a valid npm name, and names from the Deprecation_Parser.
- **Prescription**: One recommendation. Kinds: `upgrade`, `removal`, `native`, `snippet`, `npm`, `fork`.
- **Prescription_Plan**: The output of the Candidate_Planner: the subject's lifecycle state, an optional upgrade prescription, the direct prescriptions (removal, native, snippet), and the ordered, de-duplicated Npm_Candidates.
- **Prescription_Result**: The output of the Prescriber: the subject package name, its lifecycle state, the ordered prescriptions, the rejected candidates with reasons, and a `complete` flag.
- **Rejected_Candidate**: An Npm_Candidate that was not suggested, with the reason `not-on-npm`, `dead`, or `lookup-failed`.
- **Valid_Npm_Name**: A string that satisfies the npm rules for new package names: 1 to 214 characters, all lowercase, optionally `@scope/` followed by a name, no leading `.` or `_` in the name or scope, and only URL-safe characters (`a-z`, `0-9`, `-`, `.`, `_`, `~`).
- **Subject_Package**: The package being prescribed for.

## Requirements

### Requirement 1: Eligibility

**User Story:** As a developer reading my graveyard, I want prescriptions only for packages that need them, so that healthy and stable packages are not flagged for migration.

#### Acceptance Criteria

1. WHEN the Classifier state of the Subject_Package is DEAD, ZOMBIE, or DYING, THE Prescriber SHALL return a Prescription_Result containing at least one Prescription.
2. WHEN the Classifier state of the Subject_Package is ALIVE or DORMANT, THE Prescriber SHALL return a Prescription_Result with an empty prescription list, an empty rejected-candidate list, and `complete` set to true.
3. WHEN the Classifier state of the Subject_Package is ALIVE or DORMANT, THE Prescriber SHALL complete without calling the Candidate_Fetcher.
4. THE Prescriber SHALL report in the Prescription_Result the Classifier state computed from the given signals and `now`.

### Requirement 2: Load the e18e dataset and populate signals

**User Story:** As the scanner, I want each package's e18e mapping in its signals, so that the web page, the MCP server, and the prescriber all see the same replacement data.

#### Acceptance Criteria

1. THE E18e_Loader SHALL load the `preferred`, `native`, and `micro-utilities` manifests from the installed `module-replacements` package without network access.
2. THE E18e_Loader SHALL build the E18e_Index once per process and return the same E18e_Index on every later call.
3. WHEN the E18e_Parser receives a package name present in the mappings of a manifest, THE E18e_Parser SHALL return the e18e signal `{ kind, replacements }` with `kind` set to `preferred`, `native`, or `micro` for the `preferred`, `native`, and `micro-utilities` manifest respectively, and `replacements` set to the mapping's replacement IDs in manifest order.
4. WHEN the E18e_Parser receives a package name absent from all three manifests' mappings, THE E18e_Parser SHALL return null.
5. IF a package name appears in the mappings of more than one manifest, THEN THE E18e_Parser SHALL use the first manifest in the order `preferred`, `native`, `micro-utilities`.
6. THE E18e_Parser SHALL resolve each replacement ID only in the replacements table of the manifest that holds the mapping.
7. IF a mapping references a replacement ID absent from its manifest's replacements table, THEN THE E18e_Parser SHALL omit that ID from the E18e_Index entry and keep the remaining IDs.
8. IF a replacement entry has a `type` other than `documented`, `native`, `removal`, or `simple`, THEN THE E18e_Parser SHALL omit that entry from the E18e_Index.
9. THE E18e_Parser SHALL resolve a URL descriptor of type `mdn` to `https://developer.mozilla.org/en-US/docs/<id>`, of type `node` to `https://nodejs.org/<id>`, of type `e18e` to `https://e18e.dev/docs/replacements/<id>`, and an absolute URL string to the string unchanged.
10. WHEN the Signals_Aggregator builds PackageSignals for a package, THE Signals_Aggregator SHALL set the `e18e` field to the result of the E18e_Parser lookup for the package name.

### Requirement 3: Prescriptions from e18e entries

**User Story:** As a developer with a dead package, I want the replacement the community already moved to, shown by what it actually is (a package, a built-in API, a snippet, or nothing at all), so that I know what the migration involves.

#### Acceptance Criteria

1. WHEN the Subject_Package is an Eligible_Package with an e18e mapping, THE Candidate_Planner SHALL process every resolved replacement entry of the mapping in manifest order.
2. WHEN a replacement entry has type `documented` and its `replacementModule` is a Valid_Npm_Name different from the Subject_Package name, THE Candidate_Planner SHALL add the `replacementModule` to the Npm_Candidates.
3. WHEN a replacement entry has type `documented` and its `replacementModule` starts with `node:` or is not a Valid_Npm_Name, THE Candidate_Planner SHALL add a `native` Prescription whose API name is the `replacementModule`.
4. WHEN a replacement entry has type `native`, THE Candidate_Planner SHALL add a `native` Prescription carrying the entry ID as the API name, the entry description or null, the resolved documentation URL, and the entry's engine constraints.
5. WHEN a replacement entry has type `removal`, THE Candidate_Planner SHALL add a `removal` Prescription carrying the entry description and the resolved documentation URL.
6. WHEN a replacement entry has type `simple`, THE Candidate_Planner SHALL add a `snippet` Prescription carrying the entry description and the entry example, or null when the entry has no example.
7. WHEN a replacement entry has no URL of its own, THE Candidate_Planner SHALL use the resolved URL of the mapping as the documentation URL, or null when the mapping has no URL.
8. THE Candidate_Planner SHALL tag every Prescription and Npm_Candidate built from e18e data with the source `e18e-preferred`, `e18e-native`, or `e18e-micro` matching the manifest of the mapping.

### Requirement 4: Candidates from the deprecation message

**User Story:** As a developer with a deprecated package, I want Revenant to read the deprecation notice for me, so that a replacement named by the author is not missed.

#### Acceptance Criteria

1. WHEN the Deprecation_Parser receives a message, THE Deprecation_Parser SHALL return the package names that directly follow, case-insensitively, one of the phrases `use`, `moved to`, `renamed to`, `replaced by`, `superseded by`, `in favor of`, `in favour of`, `switch to`, or `migrate to`, in order of first appearance.
2. WHEN a name in the message is wrapped in backticks, single quotes, or double quotes, THE Deprecation_Parser SHALL return the name without the wrapping characters.
3. WHEN a name in the message ends with trailing punctuation (`.`, `,`, `;`, `:`, `!`, `?`, `)`), THE Deprecation_Parser SHALL return the name without the trailing punctuation.
4. WHEN a name in the message carries a version suffix (`name@1.2.3`, `@scope/name@^2`), THE Deprecation_Parser SHALL return the name without the version suffix.
5. THE Deprecation_Parser SHALL return only names that are Valid_Npm_Name values.
6. THE Deprecation_Parser SHALL exclude the Subject_Package name, compared both exactly and after lowercasing.
7. THE Deprecation_Parser SHALL exclude names in its stopword list (articles, pronouns, determiners, and common words such as `the`, `it`, `your`, `instead`, `native`, `version`, `latest`, `new`).
8. IF the word before a matched phrase is `not`, `never`, `don't`, or `do not`, THEN THE Deprecation_Parser SHALL skip that match.
9. IF the text after a matched phrase starts with a URL (a scheme followed by `://`, or `www.`), THEN THE Deprecation_Parser SHALL skip that match.
10. WHEN a returned name is followed by `or`, `and`, or `,` and then another name, THE Deprecation_Parser SHALL also return that next name, applying criteria 2 to 9 to it.
11. THE Deprecation_Parser SHALL return each name at most once.
12. THE Deprecation_Parser SHALL return at most 3 names.
13. WHEN the Subject_Package is an Eligible_Package with a non-null deprecation message, THE Candidate_Planner SHALL add each name returned by the Deprecation_Parser to the Npm_Candidates with the source `deprecation-message`.
14. WHEN a name is proposed by more than one source, THE Candidate_Planner SHALL keep one Npm_Candidate for the name with the source that proposed the name first, where e18e entries are processed before the deprecation message.

### Requirement 5: Validate and classify npm candidates

**User Story:** As a developer, I want every suggested package checked before it is suggested, so that Revenant never sends me from one dead package to another.

#### Acceptance Criteria

1. WHEN the Prescription_Plan contains at least one Npm_Candidate, THE Candidate_Resolver SHALL call the Candidate_Fetcher once with all Npm_Candidate names.
2. WHEN the Candidate_Fetcher returns `found` for a candidate, THE Candidate_Resolver SHALL classify the candidate's signals with the Classifier using the same `now` passed to the Prescriber.
3. IF a found candidate's Classifier state is DEAD or ZOMBIE, THEN THE Prescription_Assembler SHALL record the candidate as a Rejected_Candidate with reason `dead` and the candidate's state in the detail.
4. IF the Candidate_Fetcher returns `not-found` for a candidate, THEN THE Prescription_Assembler SHALL record the candidate as a Rejected_Candidate with reason `not-on-npm`.
5. IF the Candidate_Fetcher returns `error` for a candidate, omits the candidate from its result, or throws, THEN THE Prescription_Assembler SHALL record the candidate as a Rejected_Candidate with reason `lookup-failed`.
6. WHEN at least one candidate is rejected with reason `lookup-failed`, THE Prescription_Assembler SHALL set `complete` to false in the Prescription_Result.
7. WHEN no candidate is rejected with reason `lookup-failed`, THE Prescription_Assembler SHALL set `complete` to true in the Prescription_Result.
8. WHEN a found candidate's Classifier state is ALIVE, DORMANT, or DYING, THE Prescription_Assembler SHALL add an `npm` Prescription carrying the candidate name, the classified version, the candidate's LifecycleVerdict, its weekly downloads, its source, and its documentation URL.
9. IF the Npm_Fetcher receives HTTP 404 from the npm registry, THEN THE Npm_Fetcher SHALL raise a not-found error that identifies the package name, without retrying the request.
10. WHEN the default Candidate_Fetcher looks up a name, THE Candidate_Fetcher SHALL resolve the `latest` dist-tag from the npm registry and fetch the candidate's PackageSignals for that version through the Signals_Aggregator.
11. THE default Candidate_Fetcher SHALL run at most 8 lookups at the same time.
12. WHEN the Retry_Util receives a `shouldRetry` predicate that returns false for an error, THE Retry_Util SHALL rethrow that error without further attempts.

### Requirement 6: Ranking and ordering

**User Story:** As a developer, I want the best option first and the same order every time, so that I and the migration agent can trust the first prescription.

#### Acceptance Criteria

1. THE Prescription_Assembler SHALL order prescriptions by kind in this sequence: `upgrade`, `removal`, `native`, `snippet`, `npm`, `fork`.
2. THE Prescription_Assembler SHALL keep `removal`, `native`, and `snippet` prescriptions in the order the Candidate_Planner produced them.
3. THE Prescription_Assembler SHALL order `npm` prescriptions by Classifier score descending.
4. WHEN two `npm` prescriptions have equal scores, THE Prescription_Assembler SHALL order them by weekly downloads descending, with unknown downloads after every known value.
5. WHEN two `npm` prescriptions have equal scores and equal weekly downloads, THE Prescription_Assembler SHALL order them by package name ascending, comparing UTF-16 code units.
6. THE Prescription_Assembler SHALL include each npm package name at most once in the prescriptions.

### Requirement 7: Fallback

**User Story:** As a developer whose dead package has no known replacement, I want an honest answer and a way forward, so that I am not left guessing.

#### Acceptance Criteria

1. WHEN the Subject_Package is an Eligible_Package and no other Prescription remains after assembly and no candidate was rejected with reason `lookup-failed`, THE Prescription_Assembler SHALL add one `fork` Prescription with cause `none-found` and the message `No known replacement yet`.
2. WHEN the Subject_Package is an Eligible_Package and no other Prescription remains after assembly and at least one candidate was rejected with reason `lookup-failed`, THE Prescription_Assembler SHALL add one `fork` Prescription with cause `lookup-failed` and the message `Replacement candidates could not be checked`.
3. THE Prescription_Assembler SHALL include in every `fork` Prescription a reason that describes the fork-and-patch path: fork the package, apply the fix in the fork, and depend on the fork.
4. WHEN at least one non-fork Prescription remains after assembly, THE Prescription_Assembler SHALL omit the `fork` Prescription.

### Requirement 8: Fixed versions on vulnerabilities (extends blueprint section 3)

**User Story:** As a developer with a vulnerable package, I want to know the exact version that fixes it, so that the cheapest fix (an upgrade) is offered before a migration.

#### Acceptance Criteria

1. THE PackageSignals type in `packages/core/src/types.ts` SHALL define every vulnerability as `{ id, severity, hasFix, fixedVersion }`, where `fixedVersion` is a string or null.
2. WHEN the OSV_Parser parses a vulnerability record for a package at a resolved version, THE OSV_Parser SHALL set `fixedVersion` to the lowest `fixed` event value, across `SEMVER` and `ECOSYSTEM` ranges of `affected` entries whose package is that name in the `npm` ecosystem, that the Semver_Util orders after the resolved version.
3. IF no `fixed` event value of the matching `affected` entries is a parseable version ordered after the resolved version, THEN THE OSV_Parser SHALL set `fixedVersion` to null.
4. IF the resolved version is not parseable by the Semver_Util, THEN THE OSV_Parser SHALL set `fixedVersion` to null.
5. THE OSV_Parser SHALL set `hasFix` to true only when a `SEMVER` or `ECOSYSTEM` range of an `affected` entry whose package is that name in the `npm` ecosystem contains a `fixed` event.
6. FOR ALL parsed vulnerabilities, a non-null `fixedVersion` SHALL imply `hasFix` is true (invariant).

### Requirement 9: Full OSV records

**User Story:** As the scanner, I want complete vulnerability records, so that severity, fix status, and fixed versions reflect OSV data instead of placeholders.

#### Acceptance Criteria

1. WHEN the OSV_Fetcher receives batch results, THE OSV_Fetcher SHALL fetch the full record for each distinct vulnerability ID from `GET https://api.osv.dev/v1/vulns/{id}`.
2. THE OSV_Fetcher SHALL cache full vulnerability records in memory by vulnerability ID for 24 hours.
3. THE OSV_Fetcher SHALL fetch each full record through the Retry_Util with its timeout and backoff.
4. THE OSV_Fetcher SHALL run at most 8 full-record requests at the same time.
5. IF a full-record request fails after retries, THEN THE OSV_Fetcher SHALL keep the batch entry for that ID, log a warning naming the ID, and continue with the remaining IDs.
6. THE OSV_Fetcher SHALL return the vulnerabilities of each package in the order the batch response listed them.

### Requirement 10: Upgrade prescription

**User Story:** As a developer with a DYING package that has a patched release, I want "upgrade to X.Y.Z" as the first option, so that I can fix the vulnerability without migrating.

#### Acceptance Criteria

1. WHEN the Subject_Package state is DYING and at least one vulnerability has a `fixedVersion` that the Semver_Util can parse, THE Candidate_Planner SHALL add one `upgrade` Prescription.
2. THE Candidate_Planner SHALL set the target version of the `upgrade` Prescription to the highest parseable `fixedVersion` among the vulnerabilities, as ordered by the Semver_Util.
3. THE Candidate_Planner SHALL list in the `upgrade` Prescription the IDs of the vulnerabilities with a parseable `fixedVersion` as fixed and the IDs of all other vulnerabilities as unfixed, each in signal order.
4. WHEN the Subject_Package state is DEAD or ZOMBIE, THE Candidate_Planner SHALL omit the `upgrade` Prescription.

### Requirement 11: Purity and determinism

**User Story:** As a maintainer, I want the prescriber's logic testable without the network and reproducible, so that property tests can cover it and two scans of the same data agree.

#### Acceptance Criteria

1. THE Candidate_Planner, the Prescription_Assembler, the Deprecation_Parser, and the E18e_Parser SHALL compute results only from their arguments, without reading the clock, the network, the file system, or environment variables.
2. THE Prescriber SHALL take the evaluation time as a `now: Date` argument and pass the same `now` to every Classifier call.
3. WHEN the Prescriber is called twice with equal signals, `now`, E18e_Index, and Candidate_Fetcher responses, THE Prescriber SHALL return deeply equal Prescription_Results.
4. THE Candidate_Planner, the Candidate_Resolver, and the Prescription_Assembler SHALL leave their input objects unchanged.
5. THE Prescriber SHALL resolve with a Prescription_Result when the Candidate_Fetcher throws or rejects.

### Requirement 12: Semantic version utility

**User Story:** As a maintainer, I want one small, tested version comparator, so that fixed-version selection and upgrade targets follow SemVer precedence without adding a dependency.

#### Acceptance Criteria

1. WHEN the Semver_Util parses a string in SemVer 2.0.0 form `MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]`, THE Semver_Util SHALL return its major, minor, patch, prerelease identifiers, and build identifiers.
2. IF the Semver_Util receives a string outside SemVer 2.0.0 form, THEN THE Semver_Util SHALL return null.
3. THE Semver_Util SHALL format a parsed version back into a SemVer 2.0.0 string.
4. FOR ALL valid parsed versions, formatting then parsing SHALL produce an equal parsed version (round-trip property).
5. THE Semver_Util SHALL compare two parsed versions by SemVer 2.0.0 precedence, ignoring build metadata.

### Requirement 13: Prescription types and exports

**User Story:** As a consumer in the web app or the MCP server, I want one set of prescription types, so that every surface shows the same data.

#### Acceptance Criteria

1. THE `packages/core/src/types.ts` module SHALL define the Prescription union, the Prescription_Result, the Rejected_Candidate, and the prescription source union.
2. THE `packages/core/src/index.ts` module SHALL export the Prescriber, the default Candidate_Fetcher factory, the E18e_Loader, and the E18e_Parser lookup.
3. THE Prescriber SHALL attach to every Prescription a non-empty, human-readable reason that names the source of the recommendation.
