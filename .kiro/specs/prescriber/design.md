# Design Document: Prescriber

## Overview

The prescriber turns a DEAD, ZOMBIE, or DYING verdict into an ordered list of things the developer can do about it. It implements blueprint section 5 in `packages/core/src/prescriber/`, plus the two data prerequisites it needs: the e18e signal in `PackageSignals.e18e`, and a `fixedVersion` on each vulnerability.

The work splits into three stages so that the decision logic stays pure and testable without the network:

1. **Plan (pure).** `planPrescriptions(signals, now, index)` classifies the subject, then builds the upgrade prescription, the dependency-free prescriptions (removal, native, snippet), and the list of npm candidates from the e18e index and the deprecation message.
2. **Resolve (async, injected I/O).** `resolveCandidates(candidates, fetcher, now)` looks up every npm candidate through an injected `CandidateFetcher` and classifies the ones that exist.
3. **Assemble (pure).** `assemblePrescriptions(plan, outcomes)` drops DEAD and ZOMBIE candidates, ranks the rest, orders all prescriptions by kind, and adds the fallback when nothing is left.

`prescribe(signals, now, deps)` runs the three stages. The scanner, the web route, and the MCP `get_replacements` tool call `prescribe`; nothing in this spec touches those callers.

### Research findings that shaped the design

- **OSV querybatch returns IDs only.** The [querybatch documentation](https://google.github.io/osv.dev/post-v1-querybatch/) says the response contains vulnerability IDs and the `modified` field only. `fetchPackageSignals` uses querybatch, so `parseOSVVulnerabilities` currently receives records without `affected` or `severity`: every vulnerability comes out as `hasFix: false, severity: "UNKNOWN"`. Full records come from [`GET /v1/vulns/{id}`](https://google.github.io/osv.dev/get-v1-vulns/). The design adds a hydration step (Requirement 9).
- **OSV records cover several packages.** `GET https://api.osv.dev/v1/vulns/GHSA-35jh-r3h4-6jhm` lists `lodash` and `lodash-es` (fixed in `4.17.21`), `lodash.template` (only `last_affected: 4.5.0`), `lodash-template`, and the RubyGems package `lodash-rails`. Fixed versions and `hasFix` must be read only from the `affected` entry for the subject package in the `npm` ecosystem.
- **Documentation URL formats.** `module-replacements` ships `resolveDocUrl` in `dist/util.js` (exported as `module-replacements/dist/util.js` and from the package root). It maps `mdn` to `https://developer.mozilla.org/en-US/docs/<id>`, `node` to `https://nodejs.org/<id>`, `e18e` to `https://e18e.dev/docs/replacements/<id>`, and returns string URLs unchanged. I checked each form against a live page: [Node `api/fs.html`](https://nodejs.org/api/fs.html) (node entry for `node:fs`), [MDN `Web/API/Fetch_API`](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API), and [e18e `read-pkg`](https://e18e.dev/docs/replacements/read-pkg) (the `.html` form `https://e18e.dev/docs/replacements/fetch.html` also resolves). The design reuses `resolveDocUrl` instead of copying it.
- **Dataset quirks (module-replacements 3.4.0).** Seven replacement IDs (`Date`, `Promise`, `Temporal`, `URL`, `fs.existsSync`, `fs.promises.rm`, `structuredClone`) exist in more than one manifest. Their contents match today, but resolution stays per manifest so a future divergence cannot leak. Nine preferred `native` entries use plain string URLs (Bun and Deno docs). `documented` entries include `node:fs` (from `read-pkg`) and `Teleport` (from `portal-vue`), which are not npm packages. `moment` lists `day.js`, and `https://registry.npmjs.org/day.js` returns `404 {"error":"Not found"}`. The removal entry for `es6-shim` has the ID `es6-shim`, the same as the package name.
- **npm 404 handling today.** `fetchNpmMetadata` throws a plain `Error("npm registry returned 404 …")` inside `fetchWithRetry`, which retries three times (about 3 seconds of backoff) and then throws `RetryError`. A caller cannot tell "does not exist" from "network down". The design adds a typed `NpmNotFoundError` and a `shouldRetry` option.
- **Real deprecation messages** (recorded with `npm view <pkg>@<version> deprecated`), used as parser fixtures:

  | Package | Message (abridged) | Expected names |
  |---|---|---|
  | `node-sass@9.0.0` | "Please use \`sass\` or \`sass-embedded\` instead." | `sass`, `sass-embedded` |
  | `sourcemap-codec@1.4.8` | "Please use @jridgewell/sourcemap-codec instead" | `@jridgewell/sourcemap-codec` |
  | `@npmcli/move-file@2.0.1` | "This functionality has been moved to @npmcli/fs" | `@npmcli/fs` |
  | `rollup-plugin-terser@7.0.2` | "… Please use @rollup/plugin-terser" | `@rollup/plugin-terser` |
  | `eslint-loader@4.0.2` | "… Please use eslint-webpack-plugin" | `eslint-webpack-plugin` |
  | `tslint@6.1.3` | "… deprecated in favor of ESLint. Please see https://…" | none (`ESLint` is not a valid npm name) |
  | `inflight@1.0.6` | "… Do not use it. Check out lru-cache …" | none (negated, and `it` is a stopword) |
  | `querystring@0.2.1` | "… new code should use the URLSearchParams API instead." | none (`the` is a stopword) |
  | `uuid@3.4.0` | "… For CommonJS codebases, use uuid@11 …" | none (`uuid` is the package itself) |
  | `request@2.88.2` | "request has been deprecated, see https://github.com/request/request/issues/3142" | none |

  `babel-eslint@10.1.0` ("babel-eslint is now @babel/eslint-parser") is a known miss: "is now" is not in the phrase list because "this package is now deprecated" style messages would produce false candidates.
- **SemVer.** No semver library is a dependency of `packages/core`, and the project rule forbids adding one without need. The comparator needed here (parse, print, precedence per [SemVer 2.0.0 §11](https://semver.org/#spec-item-11)) is about 60 lines, so the design adds `utils/semver.ts`.
- **npm package name rules** follow [validate-npm-package-name](https://github.com/npm/validate-npm-package-name) for new packages: lowercase, at most 214 characters, URL-safe, no leading `.` or `_`, optional `@scope/`.

## Architecture

```mermaid
flowchart LR
    subgraph sources["packages/core/src/sources"]
        E18eF["e18e/fetcher.ts<br/>loadE18eIndex()"]
        E18eP["e18e/parser.ts<br/>buildE18eIndex, lookupE18e, getE18eMapping"]
        NPM["npm/fetcher.ts<br/>NpmNotFoundError"]
        OSVF["osv/fetcher.ts<br/>querybatch + /v1/vulns/{id}"]
        OSVP["osv/parser.ts<br/>hasFix, fixedVersion"]
        AGG["index.ts<br/>fetchPackageSignals"]
    end
    subgraph prescriber["packages/core/src/prescriber"]
        DP["deprecation-parser.ts"]
        PLAN["plan.ts<br/>planPrescriptions (pure)"]
        RES["resolve.ts<br/>resolveCandidates (async)"]
        ASM["assemble.ts<br/>assemblePrescriptions (pure)"]
        IDX["index.ts<br/>prescribe"]
        CF["npm-candidate-fetcher.ts<br/>createNpmCandidateFetcher"]
    end
    CLS["classifier/index.ts<br/>classify(signals, now)"]
    SEM["utils/semver.ts"]

    E18eF --> E18eP
    AGG --> E18eP
    AGG --> NPM
    AGG --> OSVF --> OSVP --> SEM
    IDX --> PLAN --> DP
    PLAN --> E18eP
    PLAN --> CLS
    PLAN --> SEM
    IDX --> RES --> CLS
    RES -. injected .-> CF
    CF --> NPM
    CF --> AGG
    IDX --> ASM
```

### Call sequence

```mermaid
sequenceDiagram
    participant C as Caller (scanner / MCP)
    participant P as prescribe
    participant PL as planPrescriptions
    participant R as resolveCandidates
    participant F as CandidateFetcher
    participant A as assemblePrescriptions
    C->>P: prescribe(signals, now, { index, fetcher })
    P->>PL: (signals, now, index)
    PL-->>P: PrescriptionPlan
    alt plan.candidates is non-empty
        P->>R: (plan.candidates, fetcher, now)
        R->>F: lookup(names)
        F-->>R: Map name → CandidateLookup (or throws)
        R-->>P: CandidateOutcome[] (candidate order)
    end
    P->>A: (plan, outcomes)
    A-->>P: PrescriptionResult
    P-->>C: PrescriptionResult
```

### Design decisions

- **Classification inside the planner.** `planPrescriptions` calls `classify(signals, now)` itself instead of receiving a verdict. The caller cannot pass a verdict that disagrees with the signals, and `now` flows to every classification from one argument (Requirement 11.2). The cost is one extra `classify` call per eligible package in the scanner, which is a pure function over a small object.
- **Batch-shaped fetcher.** `CandidateFetcher.lookup` takes all names of one package at once. The default implementation runs them through a concurrency pool of 8 today. A later implementation can batch GitHub (50 repos per GraphQL query) and OSV calls across candidates without changing the prescriber.
- **e18e data is local.** The manifests ship inside the installed `module-replacements` package, so the e18e "fetcher" makes no network call. The project rule (timeout, retry, cache for every external call) does not apply; the loader memoizes the parsed index for the life of the process instead.
- **Loading the manifests.** `sources/e18e/fetcher.ts` imports `preferredReplacements`, `nativeReplacements`, and `microUtilsReplacements` from `module-replacements`. The package's `dist/main.js` loads the JSON with `import … with { type: 'json' }`, which Node 20.10+ and Vite (Vitest) support. Risk: Next.js 14 (`apps/web`) may not parse import attributes inside `node_modules`. If `next build` fails on it, only `sources/e18e/fetcher.ts` changes, to `createRequire(import.meta.url)('module-replacements/manifests/<name>.json')` (the `./manifests/*.json` subpath is exported). The parser and prescriber are unaffected.
- **Ordering by kind (Requirement 6).** upgrade, removal, native, snippet, npm, fork. Upgrade comes first because the blueprint says so and because it is the smallest change. Removal, native, and snippet come next because they remove a dependency instead of adding a new one that could die; their e18e order is kept. npm candidates are ranked by score, then weekly downloads (unknown last), then name. Moving npm ahead of the dependency-free group is a change to one constant array, `KIND_ORDER`, in `assemble.ts`.
- **`hasFix` scoping.** `hasFix` moves from "any `affected` entry has a `fixed` event" to "an `affected` entry for this npm package has a `fixed` event". This fixes misreports such as `lodash.template` and guarantees `fixedVersion !== null ⇒ hasFix`. The classifier code does not change; its inputs become accurate.
- **Postgres cache.** The tech rules call for memory-then-Postgres caching. The existing sources only have `MemoryCache` (Postgres is pending the DB layer). The new OSV record cache follows the existing sources and uses `MemoryCache` with a 24-hour TTL.

## Components and Interfaces

### `packages/core/src/utils/semver.ts` (new)

```ts
export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: (string | number)[]; // numeric identifiers as numbers
  build: string[];
}

/** Strict SemVer 2.0.0. Returns null for anything else, including a leading "v",
 *  leading zeros in numeric identifiers, or parts above Number.MAX_SAFE_INTEGER. */
export function parseSemver(input: string): SemVer | null;

/** Inverse of parseSemver for every value parseSemver can return. */
export function formatSemver(version: SemVer): string;

/** SemVer 2.0.0 §11 precedence. Build metadata is ignored. Returns -1, 0, or 1. */
export function compareSemver(a: SemVer, b: SemVer): -1 | 0 | 1;
```

Parsing uses the official regular expression from semver.org. Numeric prerelease identifiers larger than `Number.MAX_SAFE_INTEGER` are rejected so that `number` comparisons are exact.

### `packages/core/src/utils/retry.ts` (changed)

```ts
export interface RetryOptions {
  // existing fields unchanged
  /** Return false to stop retrying and rethrow the original error. Default: always retry. */
  shouldRetry?: (error: Error) => boolean;
}
```

When `shouldRetry(error)` returns false, `fetchWithRetry` rethrows `error` itself (not wrapped in `RetryError`) immediately.

### `packages/core/src/utils/concurrency.ts` (new)

```ts
/** Maps items with at most `limit` promises in flight. Results keep input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]>;
```

Used by the OSV hydration step and the default candidate fetcher.

### `packages/core/src/sources/npm/fetcher.ts` (changed)

```ts
export class NpmNotFoundError extends Error {
  readonly packageName: string;
}
```

`fetchNpmMetadata` and `fetchNpmLatest` throw `NpmNotFoundError` on HTTP 404 and pass `shouldRetry: (e) => !(e instanceof NpmNotFoundError)` to `fetchWithRetry`. Not-found responses are not cached. Other statuses keep today's behavior.

### `packages/core/src/sources/osv/fetcher.ts` (changed)

```ts
/** GET https://api.osv.dev/v1/vulns/{encodeURIComponent(id)} through fetchWithRetry,
 *  cached in MemoryCache by `osv:vuln:<id>` for 24 hours. */
export async function fetchOSVVulnerabilityById(id: string): Promise<OSVVulnerability>;
```

`fetchOSVVulnerabilitiesBatch` keeps its signature. After the querybatch call it collects the distinct IDs across all packages, hydrates them with `mapWithConcurrency(ids, 8, fetchOSVVulnerabilityById)`, and replaces each stub with its full record. A failed hydration keeps the stub and logs `console.warn` with the ID. The per-package cache (`osv:<name>@<version>`) stores the hydrated list. The single-package `fetchOSVVulnerabilities` already uses `/v1/query`, which returns full records, and is not changed.

### `packages/core/src/sources/osv/parser.ts` (changed)

```ts
export interface ParsedVulnerability {
  id: string;
  severity: VulnerabilitySeverity;
  hasFix: boolean;
  fixedVersion: string | null;
}

export function parseOSVVulnerabilities(
  vulns: OSVVulnerability[],
  packageName: string,
  resolvedVersion: string
): OSVSignals;
```

For each record:

1. `matching = affected.filter(a => a.package.ecosystem === 'npm' && a.package.name === packageName)`.
2. `fixedEvents` = every `events[].fixed` of `SEMVER` or `ECOSYSTEM` ranges in `matching`.
3. `hasFix = fixedEvents.length > 0`.
4. `fixedVersion` = the minimum, by `compareSemver`, of the `fixedEvents` that parse and compare greater than `parseSemver(resolvedVersion)`; the original string is returned. Null when the resolved version does not parse or no event qualifies.

`parseSeverity` is unchanged. The only caller, `fetchPackageSignals`, passes `packageName` and `resolvedVersion`.

### `packages/core/src/sources/e18e/parser.ts` (new, pure)

```ts
import type { ManifestModule } from 'module-replacements';

export type E18eManifestName = 'preferred' | 'native' | 'micro-utilities';

export interface E18eRawManifests {
  preferred: ManifestModule;
  native: ManifestModule;
  microUtilities: ManifestModule;
}

export function buildE18eIndex(raw: E18eRawManifests): E18eIndex;

/** The PackageSignals.e18e value for a package, or null. */
export function lookupE18e(index: E18eIndex, packageName: string): PackageSignals['e18e'];

/** The resolved mapping (entries, docs URLs) for a package, or null. */
export function getE18eMapping(index: E18eIndex, packageName: string): E18eMapping | null;

/** True for names that satisfy the npm rules for new package names. */
export function isValidNpmName(name: string): boolean;
```

`buildE18eIndex` walks the manifests in the order preferred, native, micro-utilities. For each mapping not already indexed, it resolves each replacement ID in that manifest's own `replacements` table, skips unresolved IDs and unknown entry types, resolves URLs with `resolveDocUrl` from `module-replacements/dist/util.js`, and stores an `E18eMapping`. `isValidNpmName` lives here because both the e18e translation and the deprecation parser use it; the prescriber imports it from this module.

### `packages/core/src/sources/e18e/fetcher.ts` (new)

```ts
/** Builds the index from the installed module-replacements manifests on first call; memoized. */
export function loadE18eIndex(): E18eIndex;
```

### `packages/core/src/sources/index.ts` (changed)

`fetchPackageSignals` sets `e18e: lookupE18e(loadE18eIndex(), packageName)` and passes `packageName, resolvedVersion` to `parseOSVVulnerabilities`.

### `packages/core/src/prescriber/deprecation-parser.ts` (new, pure)

```ts
export const DEPRECATION_PHRASES: readonly string[]; // use, moved to, renamed to, replaced by,
                                                      // superseded by, in favor of, in favour of,
                                                      // switch to, migrate to
export const DEPRECATION_STOPWORDS: ReadonlySet<string>;
export const MAX_MESSAGE_CANDIDATES = 3;

export function parseDeprecationMessage(message: string, ownName: string): string[];
```

Algorithm:

1. Scan with `/\b(use|moved to|renamed to|replaced by|superseded by|in favou?r of|switch to|migrate to)\s+/gi`. Multi-word phrases match with any run of whitespace between words. `\b` before `use` and the required whitespace after it keep `because`, `used`, and `user` from matching.
2. Skip the match when the text before it ends with `not`, `never`, `don't`, `dont`, or `do not` (case-insensitive, whole word), or when the text after it starts with `/^[a-z][a-z0-9+.-]*:\/\//i` or `/^www\./i`.
3. Read the next whitespace-delimited token. Strip one pair of wrapping backticks or quotes, then strip trailing `.,;:!?)` characters (repeatedly), then strip a version suffix: for scoped names, cut at the first `@` after index 0; for unscoped names, cut at the first `@`.
4. Accept the token when `isValidNpmName(token)`, `token.toLowerCase() !== ownName.toLowerCase()`, and `!DEPRECATION_STOPWORDS.has(token.toLowerCase())`.
5. List continuation: whether or not the token was accepted, if the following text matches `/^\s*(,|or\b|and\b)\s*/i`, read the next token and repeat steps 3 to 5.
6. Collect accepted names in order of first appearance, de-duplicated, and stop at `MAX_MESSAGE_CANDIDATES`.

Stopwords: `a, an, the, this, that, these, those, it, its, them, they, your, our, their, my, his, her, any, some, another, other, one, instead, native, builtin, built-in, version, versions, v, latest, new, newer, modern, only, not, no, of, in, on, at, by, for, from, to, with, without, and, or, as, is, are, be, if, when, which, what, node, nodejs, npm, yarn, pnpm`.

### `packages/core/src/prescriber/plan.ts` (new, pure)

```ts
export const ELIGIBLE_STATES: ReadonlySet<LifecycleState>; // DEAD, ZOMBIE, DYING

export interface NpmCandidate {
  packageName: string;
  source: NpmCandidateSource;
  docsUrl: string | null;
}

export interface PrescriptionPlan {
  packageName: string;
  state: LifecycleState;
  upgrade: UpgradePrescription | null;
  direct: (RemovalPrescription | NativePrescription | SnippetPrescription)[];
  candidates: NpmCandidate[];
}

export function planPrescriptions(
  signals: PackageSignals,
  now: Date,
  index: E18eIndex
): PrescriptionPlan;
```

Steps:

1. `state = classify(signals, now).state`. If the state is not eligible, return `{ upgrade: null, direct: [], candidates: [] }`.
2. Upgrade (DYING only): parse every `fixedVersion`; if at least one parses, `toVersion` is the maximum by `compareSemver` (original string kept), `fixes` lists the IDs with a parseable `fixedVersion`, `unfixed` lists the rest, both in signal order.
3. e18e: `getE18eMapping(index, signals.name)`. For each entry in order:
   - `documented` with `isValidNpmName(replacementModule)`, not starting with `node:`, and different from `signals.name`: push an `NpmCandidate` with `docsUrl = entry.docsUrl ?? mapping.docsUrl`.
   - `documented` otherwise (except a module equal to `signals.name`, which is skipped): push a `NativePrescription` with `api = replacementModule`, `description: null`, `engines: []`.
   - `native`: push a `NativePrescription` with `api = entry.id`.
   - `removal`: push a `RemovalPrescription`.
   - `simple`: push a `SnippetPrescription`.
   Every item gets `source` from `mapping.manifest` (`e18e-preferred`, `e18e-native`, `e18e-micro`) and `docsUrl = entry.docsUrl ?? mapping.docsUrl`.
4. Deprecation message: if `signals.deprecatedMessage !== null`, append `parseDeprecationMessage(message, signals.name)` as candidates with source `deprecation-message` and `docsUrl: null`.
5. De-duplicate candidates by `packageName`, keeping the first.
6. Reasons are built here (see "Reason text" below).

### `packages/core/src/prescriber/resolve.ts` (new, async)

```ts
export type CandidateLookup =
  | { status: 'found'; signals: PackageSignals }
  | { status: 'not-found' }
  | { status: 'error'; message: string };

export interface CandidateFetcher {
  lookup(names: readonly string[]): Promise<ReadonlyMap<string, CandidateLookup>>;
}

export type CandidateOutcome =
  | { packageName: string; status: 'classified'; version: string;
      verdict: LifecycleVerdict; weeklyDownloads: number | null }
  | { packageName: string; status: 'not-found' }
  | { packageName: string; status: 'lookup-failed'; message: string };

export async function resolveCandidates(
  candidates: readonly NpmCandidate[],
  fetcher: CandidateFetcher,
  now: Date
): Promise<CandidateOutcome[]>;
```

- Empty `candidates`: returns `[]` without calling the fetcher.
- Otherwise calls `fetcher.lookup(names)` once. A thrown or rejected call turns every candidate into `lookup-failed` with the error message.
- Per candidate, in candidate order: `found` becomes `classified` with `verdict = classify(lookup.signals, now)`, `version = lookup.signals.resolvedVersion`, `weeklyDownloads = lookup.signals.weeklyDownloads`; `not-found` stays `not-found`; `error` or a missing key becomes `lookup-failed`.

### `packages/core/src/prescriber/assemble.ts` (new, pure)

```ts
export const KIND_ORDER: readonly Prescription['kind'][] =
  ['upgrade', 'removal', 'native', 'snippet', 'npm', 'fork'];

export function compareNpmPrescriptions(a: NpmPrescription, b: NpmPrescription): number;

export function assemblePrescriptions(
  plan: PrescriptionPlan,
  outcomes: readonly CandidateOutcome[]
): PrescriptionResult;
```

1. Not eligible: `{ prescriptions: [], rejected: [], complete: true }`.
2. Walk `plan.candidates` with the outcome for the same name. `classified` with state DEAD or ZOMBIE becomes a `RejectedCandidate { reason: 'dead', detail: '<name>@<version> is <STATE> (score <n>/100)' }`. `classified` with another state becomes an `NpmPrescription`. `not-found` becomes `reason: 'not-on-npm'`. `lookup-failed` (or a candidate with no outcome) becomes `reason: 'lookup-failed'` with the message as detail.
3. Sort npm prescriptions with `compareNpmPrescriptions`: score descending, then `weeklyDownloads` descending with null after every number, then `packageName` ascending by UTF-16 code unit (`a < b`, not `localeCompare`).
4. Concatenate `upgrade` (if any), `direct` items grouped by `KIND_ORDER` with a stable sort, sorted npm prescriptions.
5. If the list is empty, add one `ForkPrescription`: cause `lookup-failed` if any rejection has that reason, otherwise `none-found`.
6. `complete = !rejected.some(r => r.reason === 'lookup-failed')`.

### `packages/core/src/prescriber/index.ts` (new)

```ts
export interface PrescribeDeps {
  index: E18eIndex;
  fetcher: CandidateFetcher;
}

export async function prescribe(
  signals: PackageSignals,
  now: Date,
  deps: PrescribeDeps
): Promise<PrescriptionResult>;

export { planPrescriptions, resolveCandidates, assemblePrescriptions,
         parseDeprecationMessage, createNpmCandidateFetcher };
```

`prescribe` never rejects because of the fetcher (resolution catches fetcher failures). It does not catch bugs in its own pure code.

### `packages/core/src/prescriber/npm-candidate-fetcher.ts` (new)

```ts
export interface NpmCandidateFetcherOptions extends FetchOptions {
  concurrency?: number; // default 8
}

export function createNpmCandidateFetcher(options?: NpmCandidateFetcherOptions): CandidateFetcher;
```

Per name, inside `mapWithConcurrency`: `fetchNpmMetadata(name)`; `NpmNotFoundError` gives `not-found`; a missing `dist-tags.latest` gives `error`; otherwise `fetchPackageSignals(name, latest, options)` gives `found`. Any other thrown error gives `error` with its message. The adapter never throws.

### Reason text

Reasons are plain and precise; the spooky voice belongs in the UI copy, not in data. Templates (numbers and names filled in):

| Kind | Reason |
|---|---|
| upgrade | `Upgrade to {toVersion} to fix {n} known vulnerabilit{y\|ies}: {ids}.` plus ` {m} remain without a fix: {ids}.` when `unfixed` is non-empty |
| removal | `{label} says {name} is no longer needed: {description}` |
| native | `{label} lists the built-in {api} as a replacement.` |
| snippet | `{label} lists a short code replacement: {description}` |
| npm | `{label} suggests {pkg}. {pkg}@{version} is {STATE} with a health score of {score}/100.` |
| fork, none-found | `No known replacement yet. Fork {name}, apply the fix in your fork, and depend on the fork until a maintained replacement exists.` |
| fork, lookup-failed | `Replacement candidates ({names}) could not be checked. Fork {name}, apply the fix in your fork, and depend on the fork, or scan again later.` |

`{label}` is `e18e (preferred)`, `e18e (native)`, `e18e (micro-utilities)`, or `The npm deprecation notice`.

## Data Models

### Changes to `packages/core/src/types.ts`

```ts
export interface PackageSignals {
  // …unchanged fields…
  vulns: {
    id: string;
    severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';
    hasFix: boolean;
    fixedVersion: string | null; // NEW (extends blueprint section 3)
  }[];
  e18e: { kind: 'preferred' | 'native' | 'micro'; replacements: string[] } | null; // now populated
}

export type E18ePrescriptionSource = 'e18e-preferred' | 'e18e-native' | 'e18e-micro';
export type NpmCandidateSource = E18ePrescriptionSource | 'deprecation-message';
export type PrescriptionSource = NpmCandidateSource | 'osv' | 'fallback';

export interface EngineConstraint {
  engine: string;            // e.g. "nodejs", "chrome", "bun"
  minVersion: string | null;
  maxVersion: string | null;
}

export interface UpgradePrescription {
  kind: 'upgrade';
  source: 'osv';
  toVersion: string;
  fixes: string[];           // vuln IDs fixed by toVersion
  unfixed: string[];         // vuln IDs with no known fixed version
  reason: string;
}

export interface RemovalPrescription {
  kind: 'removal';
  source: E18ePrescriptionSource;
  description: string;
  docsUrl: string | null;
  reason: string;
}

export interface NativePrescription {
  kind: 'native';
  source: E18ePrescriptionSource;
  api: string;               // e18e ID ("fetch", "Object.assign") or module ("node:fs", "Teleport")
  description: string | null;
  docsUrl: string | null;
  engines: EngineConstraint[];
  reason: string;
}

export interface SnippetPrescription {
  kind: 'snippet';
  source: E18ePrescriptionSource;
  description: string;
  example: string | null;
  docsUrl: string | null;
  reason: string;
}

export interface NpmPrescription {
  kind: 'npm';
  source: NpmCandidateSource;
  packageName: string;
  version: string;           // the latest version that was classified
  verdict: LifecycleVerdict; // state is ALIVE, DORMANT, or DYING
  weeklyDownloads: number | null;
  docsUrl: string | null;
  reason: string;
}

export interface ForkPrescription {
  kind: 'fork';
  source: 'fallback';
  cause: 'none-found' | 'lookup-failed';
  message: 'No known replacement yet' | 'Replacement candidates could not be checked';
  reason: string;
}

export type Prescription =
  | UpgradePrescription
  | RemovalPrescription
  | NativePrescription
  | SnippetPrescription
  | NpmPrescription
  | ForkPrescription;

export interface RejectedCandidate {
  packageName: string;
  source: NpmCandidateSource;
  reason: 'not-on-npm' | 'dead' | 'lookup-failed';
  detail: string;
}

export interface PrescriptionResult {
  packageName: string;
  state: LifecycleState;
  prescriptions: Prescription[]; // index 0 is the first recommendation
  rejected: RejectedCandidate[]; // in candidate order
  complete: boolean;             // false when any candidate lookup failed
}
```

### e18e index (internal to `sources/e18e/parser.ts`)

```ts
export type E18eEntry =
  | { type: 'documented'; id: string; replacementModule: string; docsUrl: string | null }
  | { type: 'native'; id: string; description: string | null; docsUrl: string | null;
      engines: EngineConstraint[] }
  | { type: 'removal'; id: string; description: string; docsUrl: string | null }
  | { type: 'simple'; id: string; description: string; example: string | null;
      docsUrl: string | null };

export interface E18eMapping {
  packageName: string;
  manifest: E18eManifestName;
  docsUrl: string | null;       // resolved mapping URL (e18e page), if any
  replacementIds: string[];     // resolved IDs, manifest order (feeds PackageSignals.e18e)
  entries: E18eEntry[];         // same order as replacementIds
}

export interface E18eIndex {
  readonly mappings: ReadonlyMap<string, E18eMapping>;
}
```

### Example: `request@2.88.2` (deprecated and heavily downloaded, so ZOMBIE; e18e preferred)

Assuming `ofetch` is ALIVE with score 100 and `ky` is ALIVE with score 100, and `ofetch` has more weekly downloads:

```json
{
  "packageName": "request",
  "state": "ZOMBIE",
  "prescriptions": [
    { "kind": "native", "source": "e18e-preferred", "api": "fetch", "description": null,
      "docsUrl": "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API",
      "engines": [{ "engine": "nodejs", "minVersion": "18.0.0", "maxVersion": null }, "…"],
      "reason": "e18e (preferred) lists the built-in fetch as a replacement." },
    { "kind": "npm", "source": "e18e-preferred", "packageName": "ofetch", "version": "…",
      "verdict": { "state": "ALIVE", "score": 100, "…": "…" }, "weeklyDownloads": "…",
      "docsUrl": "https://e18e.dev/docs/replacements/fetch", "reason": "…" },
    { "kind": "npm", "source": "e18e-preferred", "packageName": "ky", "…": "…" }
  ],
  "rejected": [],
  "complete": true
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection on redundancy: candidate accounting implies the no-DEAD rule, because a classified DEAD or ZOMBIE candidate must land in `rejected`. The no-DEAD rule stays a separate property because blueprint section 5 names it explicitly, and its generator biases candidates toward deprecated and archived signals so the DEAD and ZOMBIE paths are hit on most runs. Kind order and npm ranking stay separate because they fail for different bugs. URL resolution, negation, URL skipping, and list continuation in the deprecation parser are covered by example tests, not properties.

### Property 1: No DEAD or ZOMBIE suggestion

*For any* subject signals, `now`, e18e index, and Candidate_Fetcher responses, every `npm` prescription in the result has `verdict.state` equal to ALIVE, DORMANT, or DYING, and every found candidate whose classification at `now` is DEAD or ZOMBIE appears in `rejected` with reason `dead`.

**Validates: Requirements 5.3, 5.8**

### Property 2: npm ranking is a strict total order

*For any* result, each consecutive pair `(a, b)` of `npm` prescriptions satisfies `compareNpmPrescriptions(a, b) < 0`: `a.verdict.score > b.verdict.score`, or equal scores and `a` has more weekly downloads (null counts as fewer than any number), or equal scores and downloads and `a.packageName < b.packageName` by code unit. In particular, scores are non-increasing and no package name appears twice.

**Validates: Requirements 6.3, 6.4, 6.5, 6.6**

### Property 3: Prescriptions are grouped by kind in the fixed order

*For any* result, the index in `KIND_ORDER` of each prescription's kind is non-decreasing along the list, and the subsequence of `removal`, `native`, and `snippet` prescriptions equals the plan's `direct` list after a stable grouping by `KIND_ORDER`.

**Validates: Requirements 6.1, 6.2**

### Property 4: Determinism and purity

*For any* subject signals, `now`, e18e index, and fixed Candidate_Fetcher responses, two calls to `prescribe` return deeply equal results, the inputs are deeply equal to snapshots taken before the calls, the result state equals `classify(signals, now).state`, and the calls succeed while `Date.now` and global `fetch` are stubbed to throw.

**Validates: Requirements 1.4, 11.1, 11.3, 11.4**

### Property 5: Healthy packages get no prescriptions and no lookups

*For any* subject signals and `now` whose classification is ALIVE or DORMANT, and any e18e index (including one that maps the subject name), `prescribe` returns empty `prescriptions` and `rejected`, `complete: true`, and the Candidate_Fetcher is called zero times.

**Validates: Requirements 1.2, 1.3**

### Property 6: Eligible packages always get a prescription

*For any* subject signals and `now` whose classification is DEAD, ZOMBIE, or DYING, any e18e index, and any Candidate_Fetcher behavior (including throwing), the result has at least one prescription; a `fork` prescription is present exactly when it is the only prescription; its cause is `lookup-failed` exactly when some rejection has reason `lookup-failed`; and every prescription has a non-empty `reason`.

**Validates: Requirements 1.1, 7.1, 7.2, 7.4, 13.3**

### Property 7: Every candidate is accounted for exactly once

*For any* eligible subject, e18e index, and Candidate_Fetcher behavior (a full map, a partial map, a map with `error` entries, a throwing call, or a rejected promise), `prescribe` resolves; the fetcher is called once with exactly the plan's candidate names when there are candidates; each candidate name appears exactly once across the `npm` prescriptions and `rejected`; a `found` candidate classified ALIVE, DORMANT, or DYING appears as an `npm` prescription whose `verdict` deeply equals `classify(foundSignals, now)`; `not-found` maps to `not-on-npm`; `error`, a missing key, a throw, or a rejection maps to `lookup-failed`; and `complete` is false exactly when some rejection has reason `lookup-failed`.

**Validates: Requirements 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 11.2, 11.5**

### Property 8: Deprecation parser output invariants

*For any* message string and own package name (including messages built to contain the own name after every phrase, in any letter case, quoted, versioned, or punctuated), every name returned by `parseDeprecationMessage` satisfies `isValidNpmName`, differs from the own name after lowercasing both, is not in `DEPRECATION_STOPWORDS`, and appears once, and the result has at most 3 names.

**Validates: Requirements 4.5, 4.6, 4.7, 4.11, 4.12**

### Property 9: Deprecation parser finds an embedded name

*For any* valid npm name `n` that is not a stopword, differs from the own name, does not end in `.`, and, when unwrapped, does not start with `www.`, any phrase `p` from `DEPRECATION_PHRASES` in any letter case, any wrapping (none, backticks, single quotes, double quotes), any optional version suffix, any optional trailing punctuation, and filler text drawn from words that contain no phrase, negation, or URL, the message `filler + p + " " + wrap(n + suffix) + punct + filler` parses to a list containing `n`. Names ending in `.` and unwrapped names starting with `www.` are excluded because Requirement 4.3 strips a trailing `.` as punctuation and Requirement 4.9 skips text that starts with `www.` as a URL, so the parser cannot recover them as written.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

### Property 10: e18e entries translate by entry type

*For any* eligible subject and generated e18e index in which the subject has a mapping, the plan contains, in mapping order, one output per resolved entry: a `documented` entry with a valid npm name other than `node:…` and other than the subject becomes an `NpmCandidate`; any other `documented` entry not equal to the subject becomes a `native` prescription with `api` equal to the module; `native`, `removal`, and `simple` entries become `native`, `removal`, and `snippet` prescriptions; every output's `source` matches the mapping's manifest; every output's `docsUrl` is the entry URL, else the mapping URL, else null; and candidates are unique by name, with e18e-sourced names keeping their e18e source when the deprecation message repeats them.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.13, 4.14**

### Property 11: e18e index lookup resolves within the owning manifest

*For any* three generated raw manifests (with package names repeated across manifests, replacement IDs repeated across manifests with different contents, dangling IDs, and unknown entry types), `lookupE18e(buildE18eIndex(raw), name)` returns null for names in no mapping; otherwise it returns `kind` for the first manifest in the order preferred, native, micro-utilities that maps the name, and `replacements` equal to that mapping's IDs, in order, filtered to IDs that exist in the same manifest with a known type; and each resolved entry is built from that manifest's table, not another's.

**Validates: Requirements 2.3, 2.4, 2.5, 2.6, 2.7, 2.8**

### Property 12: Upgrade prescription

*For any* eligible subject with generated vulnerabilities (mixing parseable, unparseable, and null `fixedVersion` values), the plan has an `upgrade` prescription exactly when the state is DYING and some `fixedVersion` parses; when present, `toVersion` is one of the parseable fixed versions and `compareSemver(toVersion, v) >= 0` for every parseable `v`, `fixes` lists the IDs with a parseable `fixedVersion` in signal order, `unfixed` lists the remaining IDs in signal order. (That the upgrade comes first in the final list follows from the kind-order property.)

**Validates: Requirements 10.1, 10.2, 10.3, 10.4**

### Property 13: OSV fixed version matches a reference model

*For any* generated OSV records (several `affected` entries per record with mixed package names, ecosystems `npm` and others, range types `SEMVER`, `ECOSYSTEM`, and `GIT`, and `fixed` values that are valid, invalid, below, equal to, or above the resolved version) and any resolved version (parseable or not), `parseOSVVulnerabilities(records, name, resolvedVersion)` returns, per record, `hasFix` and `fixedVersion` equal to a naive reference that filters matching entries and sorts candidates with `compareSemver`; and a non-null `fixedVersion` always comes with `hasFix: true`.

**Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6**

### Property 14: SemVer round trip

*For any* generated `SemVer` value (numeric parts up to `Number.MAX_SAFE_INTEGER`, prerelease identifiers mixing numbers and alphanumerics, optional build identifiers), `parseSemver(formatSemver(v))` deeply equals `v`.

**Validates: Requirements 12.1, 12.3, 12.4**

### Property 15: SemVer precedence is a total order that ignores build metadata

*For any* generated versions `a`, `b`, `c`: `compareSemver(a, a) === 0`; `compareSemver(a, b) === -compareSemver(b, a)`; if `compareSemver(a, b) <= 0` and `compareSemver(b, c) <= 0` then `compareSemver(a, c) <= 0`; changing only `build` does not change any comparison result; and a version with a non-empty prerelease compares lower than the same `major.minor.patch` without one.

**Validates: Requirements 12.5**

### Property 16: Bounded concurrency preserves order

*For any* list of items, limit between 1 and 16, and per-item completion delays, `mapWithConcurrency(items, limit, fn)` resolves to results in input order, calls `fn` once per item, and never has more than `limit` calls in flight.

**Validates: Requirements 5.11, 9.4**

## Error Handling

| Failure | Where | Behavior |
|---|---|---|
| npm returns HTTP 404 for a candidate | `fetchNpmMetadata` | Throws `NpmNotFoundError` on the first attempt (no retry, not cached). The candidate fetcher returns `not-found`; the assembler rejects it as `not-on-npm`. |
| npm timeout, 5xx, or bad JSON for a candidate | `fetchWithRetry` → candidate fetcher | Retried with backoff, then `error` with the message. Rejected as `lookup-failed`; `complete: false`. Never suggested, because it cannot be shown to be not DEAD. |
| Candidate has no `dist-tags.latest` | candidate fetcher | `error` ("no latest version"), so `lookup-failed`. |
| Candidate fetcher throws or rejects | `resolveCandidates` | Caught. Every candidate becomes `lookup-failed`. `prescribe` resolves. |
| Fetcher result is missing a name | `resolveCandidates` | That candidate becomes `lookup-failed`. |
| Everything rejected for lookup failures | `assemblePrescriptions` | `fork` with cause `lookup-failed` and message `Replacement candidates could not be checked`, instead of "No known replacement yet". |
| GitHub or downloads failure while classifying a candidate | `fetchPackageSignals` (existing) | Existing behavior: `repoStatus: 'unknown'` or `weeklyDownloads: null`. The candidate is still classified on the remaining signals. |
| OSV querybatch fails | `fetchOSVVulnerabilitiesBatch` (existing) | Existing behavior: empty vulnerability lists, warning logged. |
| OSV full record fails after retries | hydration step | Keeps the ID-only stub (`hasFix: false`, `severity: 'UNKNOWN'`, `fixedVersion: null`), logs `console.warn` with the ID, continues. |
| Unparseable resolved version or fixed event | OSV parser | `fixedVersion: null`. `hasFix` still reflects the presence of a `fixed` event for the package. |
| Unresolved e18e ID or unknown entry type | `buildE18eIndex` | Skipped. Remaining entries are kept. |
| Malformed deprecation message (empty, only punctuation, very long) | `parseDeprecationMessage` | Returns the names it can find, possibly `[]`. Never throws. |

The pure stages do not catch their own errors: a thrown error there is a bug and should fail tests, not be hidden.

## Testing Strategy

### Tools and conventions

- Vitest (`pnpm --filter @revenant/core test`, which runs `vitest --run`) and fast-check 4 (already in `devDependencies`). No new dependencies.
- Property tests live next to the code as `*.pbt.test.ts`, one file per property, following `packages/core/src/classifier/`. Each runs at least 100 iterations (`fc.assert(prop, { numRuns: 200 })`) and starts with a tag comment: `// Feature: prescriber, Property {n}: {title}`.
- Each correctness property is implemented by exactly one property-based test.
- Fixture-based tests load files with `join(process.cwd(), '../../fixtures', …)`, the same as `sources/npm/parser.test.ts`.
- Network is never used in tests. I/O tests stub `globalThis.fetch` with `vi.fn` returning recorded fixtures, and use `vi.useFakeTimers()` or small retry delays to keep retry tests fast.

### Recorded fixtures (new)

| File | Recorded from | Used by |
|---|---|---|
| `fixtures/e18e/manifests-subset.json` | Verbatim mappings and their replacement entries from module-replacements 3.4.0 for `request`, `node-fetch`, `moment`, `read-pkg`, `portal-vue`, `bcrypt` (string Bun URL), `object-assign`, `left-pad`, `es6-shim`, `is-number` | `sources/e18e/parser.test.ts` |
| `fixtures/osv/GHSA-35jh-r3h4-6jhm.json` | `GET https://api.osv.dev/v1/vulns/GHSA-35jh-r3h4-6jhm` | OSV parser and fetcher tests (multi-package record) |
| `fixtures/osv/querybatch-lodash@4.17.20.json` | `POST https://api.osv.dev/v1/querybatch` for `lodash@4.17.20` | OSV fetcher hydration test (ID-only response) |
| `fixtures/npm/not-found-day.js.json` | `GET https://registry.npmjs.org/day.js` (status and body) | npm fetcher 404 test, prescriber `moment` example |
| `fixtures/npm/deprecation-messages.json` | `npm view <pkg>@<version> deprecated` for the ten packages in the research table | deprecation parser fixture test |

`packages/core/scripts/record-fixtures.ts` gains subcommands to record these, so they can be refreshed.

### Unit and example tests

- `utils/semver.test.ts`: the semver.org precedence chain (`1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0`); rejection of `v1.2.3`, `1.2`, `01.2.3`, `1.2.3-01`, `""`.
- `utils/retry.test.ts`: `shouldRetry` returning false rethrows the same error after one attempt; default behavior still retries.
- `sources/npm/fetcher.test.ts`: 404 raises `NpmNotFoundError` after exactly one `fetch` call; 500 still retries.
- `sources/osv/parser.test.ts`: existing cases updated to the new signature; with the GHSA fixture, `lodash@4.17.20` gives `fixedVersion: '4.17.21'`, `hasFix: true`; `lodash.template@4.5.0` gives `hasFix: false`, `fixedVersion: null`; `lodash@4.17.21` gives `fixedVersion: null`.
- `sources/osv/fetcher.test.ts`: querybatch fixture followed by hydration requests, one per distinct ID, cached on the second call, stub kept and warning logged when one ID returns 500 after retries, order preserved.
- `sources/e18e/parser.test.ts` (fixture subset): URL resolution for `mdn`, `node`, `e18e`, string, and absent; `read-pkg` gives a `node:fs` documented entry with `https://nodejs.org/api/fs.html`; ID collisions resolved per manifest.
- `sources/e18e/fetcher.test.ts` (real installed manifests): mapping counts 473, 320, 150; `request` is `{ kind: 'preferred', replacements: ['fetch', 'ofetch', 'ky'] }`; `object-assign` is `{ kind: 'native', replacements: ['Object.assign'] }` with MDN URL `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/assign`; `is-number` is `{ kind: 'micro', replacements: ['snippet::is-number'] }` with example `typeof value === "number"`; memoization returns the same object.
- `prescriber/deprecation-parser.test.ts`: each row of `fixtures/npm/deprecation-messages.json` gives its expected names; negation (`do not use foo`, `never use foo`); URL skip (`moved to https://github.com/a/b`, `moved to www.example.com`); list continuation (`use a, b or c`).
- `prescriber/plan.test.ts`: `request` plan with the real index (native `fetch`, candidates `ofetch`, `ky` with docs URL `https://e18e.dev/docs/replacements/fetch`); `portal-vue` gives native `Teleport`; `es6-shim` gives a removal; DYING `lodash@4.17.20` with `fixedVersion: '4.17.21'` gives `upgrade` to `4.17.21`.
- `prescriber/index.test.ts`: `prescribe` with the real index and a fake fetcher: `moment` with `day.js` not-found rejects it as `not-on-npm` and keeps `date-fns` and `luxon`; a DEAD-only candidate set produces `fork` with `No known replacement yet`; a throwing fetcher produces `fork` with cause `lookup-failed` and `complete: false`; fork reason names the package and the fork-and-patch steps; package-root exports resolve.
- `prescriber/npm-candidate-fetcher.test.ts`: stubbed `fetch` with fixtures: a found package is classified at its `latest` version; `day.js` gives `not-found`; a 500 gives `error`; no more than 8 lookups in flight.
- `sources/index.test.ts`: with stubbed `fetch`, `fetchPackageSignals('request', '2.88.2')` returns `e18e` equal to the real lookup.

### Property-based tests

| Property | File |
|---|---|
| 1 No DEAD or ZOMBIE suggestion | `prescriber/never-dead.pbt.test.ts` |
| 2 npm ranking | `prescriber/ranking.pbt.test.ts` |
| 3 Kind order | `prescriber/kind-order.pbt.test.ts` |
| 4 Determinism and purity | `prescriber/determinism.pbt.test.ts` |
| 5 Healthy packages | `prescriber/healthy.pbt.test.ts` |
| 6 Eligible packages | `prescriber/eligible.pbt.test.ts` |
| 7 Candidate accounting | `prescriber/accounting.pbt.test.ts` |
| 8 Parser invariants | `prescriber/deprecation-invariants.pbt.test.ts` |
| 9 Parser finds embedded name | `prescriber/deprecation-embedded.pbt.test.ts` |
| 10 e18e translation | `prescriber/e18e-translation.pbt.test.ts` |
| 11 e18e index lookup | `sources/e18e/index-lookup.pbt.test.ts` |
| 12 Upgrade | `prescriber/upgrade.pbt.test.ts` |
| 13 OSV fixed version | `sources/osv/fixed-version.pbt.test.ts` |
| 14 SemVer round trip | `utils/semver-roundtrip.pbt.test.ts` |
| 15 SemVer precedence | `utils/semver-order.pbt.test.ts` |
| 16 Bounded concurrency | `utils/concurrency.pbt.test.ts` |

Generators are test-only modules, like `classifier/arbitraries.ts`, placed next to the code they exercise:

- `utils/semver.arbitraries.ts`: `semverArb` and `semverStringArb`, used by the SemVer, OSV, and upgrade properties.
- `sources/e18e/arbitraries.ts`: `rawManifestsArb`, three manifests over small pools of package names and replacement IDs, so that names and IDs collide across manifests; includes dangling IDs, unknown types, `node:` and uppercase `documented` modules, and every URL form.

`prescriber/arbitraries.ts` builds on both:

- `NAME_POOL`: about 12 valid npm names used as candidates by both the manifests and the deprecation-message templates, so fetcher scenarios can cover every possible candidate.
- `fetcherScenarioArb`: per pool name one of `found` (signals from `signalsArb` with the name set; biased toward `deprecatedMessage` and `repoStatus: 'archived'` so DEAD and ZOMBIE occur often), `not-found`, `error`, or missing; plus a mode of `map`, `throw`, or `reject`. `fakeFetcher(scenario)` turns it into a `CandidateFetcher` that records its calls.
- `subjectArb`: signals from `signalsArb` with the name drawn from mapped names most of the time and a deprecation message built from phrase templates over `NAME_POOL`. Eligible-only and healthy-only variants filter by `classify(...).state`.

`classifier/arbitraries.ts` changes `vulnArb` to include `fixedVersion` (null, or a `semverStringArb` value only when `hasFix` is true), which keeps the classifier generators valid for the new type.

### Known limitations (not addressed by this spec)

- A package deprecated only for old versions (`uuid@3.4.0`: "use uuid@11") gets no "upgrade to the latest version of itself" prescription, because the parser excludes the package's own name and the upgrade path is limited to vulnerabilities. This is common and worth a follow-up.
- "X is now Y" messages (`babel-eslint`) are not parsed.
- `native` prescriptions carry `engines` but are not filtered by target runtime, so Bun-only APIs (for example `Bun.CryptoHasher` for `bcrypt`) are listed for Node projects. Consumers can show the engines.
- The upgrade target is the highest per-vulnerability fixed version. If a later release reintroduced a vulnerability, that version may not fix everything.
- Candidate lookups call GitHub once per candidate. Batching across candidates is possible later behind the same `CandidateFetcher` interface.
- `parseSeverity` expects a numeric score at the end of the CVSS vector string, which real OSV vectors do not include, so severity falls back to `database_specific.severity`. Out of scope here; noted for the sources spec.
- Blueprint section 3 must be updated to add `fixedVersion` after this spec is approved.
