/**
 * Shared fast-check generators for prescriber property tests.
 *
 * Test-only module: import it from `*.pbt.test.ts` files, never from runtime code.
 *
 * A subject is `{ signals, now, index }`: the package under prescription, the
 * evaluation time, and a generated e18e index (`makeRawManifestsArb()` from
 * `sources/e18e/arbitraries.ts` passed through `buildE18eIndex`). Pass all three
 * to `planPrescriptions(signals, now, index)` or `prescribe(signals, now, { index, fetcher })`.
 *
 * Every lifecycle state is forced by construction (no filtering): each
 * per-state builder sets exactly the signals the classifier rules need, and
 * covers the whole set of signals that classify to that state. Each generated
 * subject is checked with `classify` and the generator throws if a builder
 * ever disagrees with the classifier.
 *
 * Stable exports (later property tests depend on these names and shapes):
 * - `NAME_POOL`             12 valid npm names. Every npm candidate a subject can
 *                           produce is in this pool: it contains every valid npm name
 *                           in `DOCUMENTED_MODULE_POOL` (e18e `documented` modules), and
 *                           deprecation templates only name pool entries or the
 *                           subject itself. Fetcher scenarios (task 7.5) key on it.
 * - `ALL_STATES`, `HEALTHY_STATES`  the five states, and ALIVE + DORMANT.
 * - `Subject`               `{ signals: PackageSignals; now: Date; index: E18eIndex }`.
 * - `SubjectArbOptions`, `makeSubjectArb(options)`  subjects whose state is drawn
 *                           uniformly from `options.states` (default: all five).
 * - `subjectArb`            any of the five states. The name is a mapped name of the
 *                           generated index most of the time (otherwise an e18e pool
 *                           name, a `NAME_POOL` name, or an unmapped name);
 *                           `signals.e18e` equals `lookupE18e(index, name)`.
 * - `eligibleSubjectArb`    always DEAD, ZOMBIE, or DYING (`ELIGIBLE_STATES`).
 * - `healthySubjectArb`     always ALIVE or DORMANT.
 * - `subjectIndexArb`       the generated `E18eIndex` used by subjects.
 * - `deprecationTemplateArb`, `renderDeprecationTemplate(template, ownName)`,
 *   `deprecationMessageArb(ownName)`  deprecation messages built from phrase
 *                           templates over `NAME_POOL` (phrases from `DEPRECATION_PHRASES`
 *                           in mixed case, wrapped/versioned/punctuated names, lists,
 *                           the subject's own name, negations, URLs, and plain notices).
 *                           Templates use `SELF_PLACEHOLDER` for the subject's own name.
 * - `parseableFixedVersionArb`, `unparseableFixedVersionArb`  fixed version strings that
 *                           `parseSemver` accepts / rejects.
 * - `fixedVulnArb`          `hasFix: true`; `fixedVersion` null, parseable, or unparseable.
 * - `unfixedVulnArb`        `hasFix: false`, `fixedVersion: null`.
 * - `subjectVulnArb`        either of the two; keeps `fixedVersion !== null ⇒ hasFix`.
 * - `subjectVulnsArb`       0..6 of `subjectVulnArb`.
 * - `fixedVersionKind(v)`   `'null' | 'parseable' | 'unparseable'` for a vulnerability.
 *
 * Fetcher scenarios (Candidate_Fetcher behavior for resolution properties):
 * - `ScenarioLookup`        `CandidateLookup | { status: 'missing' }`. `missing` means the
 *                           fetcher's map has no key for that name.
 * - `FetcherMode`           `'map' | 'throw' | 'reject'`.
 * - `FetcherScenario`       `{ mode, lookups, errorMessage }`. `lookups` has one entry per
 *                           `NAME_POOL` name. `errorMessage` is the message of the error
 *                           thrown or rejected in `throw` / `reject` mode.
 * - `fetcherScenarioArb(now)`  a scenario whose `found` signals have dates relative to
 *                           `now` (built with `signalsArb(now)`) and `name` equal to the
 *                           looked-up name. Pass the subject's `now` so candidates are
 *                           classified at the same time as the subject, e.g.
 *                           `eligibleSubjectArb.chain((s) => fetcherScenarioArb(s.now).map((f) => ({ s, f })))`.
 *                           Kinds are weighted found 4, not-found 1, error 1, missing 1;
 *                           modes map 6, throw 1, reject 1. `found` signals are biased:
 *                           2/5 forced DEAD or ZOMBIE (deprecated or archived), 2/5 forced
 *                           not DEAD or ZOMBIE (no deprecation, repo `ok` or `unknown`),
 *                           1/5 unconstrained `signalsArb(now)`.
 * - `scenarioLookup(scenario, name)`  the `ScenarioLookup` for a name (`missing` for names
 *                           outside `NAME_POOL`).
 * - `RecordingFetcher`, `fakeFetcher(scenario)`  a `CandidateFetcher` that records a copy
 *                           of each `lookup` call's names, in order, in `calls`. `map` mode
 *                           resolves to a map with the requested names that are not
 *                           `missing`; `throw` mode throws synchronously; `reject` mode
 *                           returns a rejected promise.
 *
 * DYING subjects come from two paths (an unfixed vulnerability, or vulnerabilities
 * with a stale commit), so the upgrade prescription is reachable with and without
 * `unfixed` entries. Deprecation messages appear only on DEAD and ZOMBIE subjects,
 * because the classifier makes any deprecated package DEAD or ZOMBIE.
 */
import fc from 'fast-check';
import { classify, STALE_DAYS, ZOMBIE_DOWNLOADS } from '../classifier/index.js';
import { DAY_MS, signalsAndNowArb, signalsArb, vulnArb } from '../classifier/arbitraries.js';
import {
  E18E_PACKAGE_NAME_POOL,
  E18E_REPLACEMENT_ID_POOL,
  makeRawManifestsArb,
  PROTOTYPE_KEYS,
} from '../sources/e18e/arbitraries.js';
import { buildE18eIndex, lookupE18e, type E18eIndex } from '../sources/e18e/parser.js';
import type { LifecycleState, PackageSignals } from '../types.js';
import { parseSemver } from '../utils/semver.js';
import { invalidSemverStringArb, semverStringArb } from '../utils/semver.arbitraries.js';
import { DEPRECATION_PHRASES } from './deprecation-parser.js';
import type { CandidateFetcher, CandidateLookup } from './resolve.js';

type Vuln = PackageSignals['vulns'][number];
type RepoStatus = PackageSignals['repoStatus'];

// ---------------------------------------------------------------------------
// Pools and states
// ---------------------------------------------------------------------------

/**
 * Candidate names. Includes every valid npm name in `DOCUMENTED_MODULE_POOL`
 * (`ofetch`, `ky`, `dayjs`, `day.js`, `date-fns`, `@npmcli/fs`, `request`,
 * `moment`) plus names that appear only in deprecation templates.
 */
export const NAME_POOL: readonly string[] = [
  'ofetch',
  'ky',
  'dayjs',
  'day.js',
  'date-fns',
  'luxon',
  '@npmcli/fs',
  'sass',
  'sass-embedded',
  '@jridgewell/sourcemap-codec',
  'request',
  'moment',
];

export const ALL_STATES: readonly LifecycleState[] = ['ALIVE', 'DORMANT', 'DYING', 'DEAD', 'ZOMBIE'];
export const HEALTHY_STATES: readonly LifecycleState[] = ['ALIVE', 'DORMANT'];
const ELIGIBLE: readonly LifecycleState[] = ['DEAD', 'ZOMBIE', 'DYING'];

/** Names that no generated manifest maps. */
const UNMAPPED_NAMES: readonly string[] = ['unmapped-pkg', '@acme/unmapped', 'legacy-thing'];

// ---------------------------------------------------------------------------
// e18e index
// ---------------------------------------------------------------------------

/**
 * Replacement IDs for subject indexes: the default pool without the prototype
 * keys (those stress the parser, which Property 11 covers), so fewer mapping
 * IDs dangle and more mappings have resolved entries.
 */
const SUBJECT_REPLACEMENT_IDS: readonly string[] = E18E_REPLACEMENT_ID_POOL.filter(
  (id) => !PROTOTYPE_KEYS.includes(id)
);

/**
 * A generated e18e index (names and IDs colliding across manifests, dangling
 * IDs, unknown types, every entry type and URL form).
 */
export const subjectIndexArb: fc.Arbitrary<E18eIndex> = makeRawManifestsArb({
  replacementIds: SUBJECT_REPLACEMENT_IDS,
}).map(buildE18eIndex);

// ---------------------------------------------------------------------------
// Vulnerabilities
// ---------------------------------------------------------------------------

/** Strings `parseSemver` accepts: canonical SemVer, plus small `x.y.z` so maxima often tie or nest. */
export const parseableFixedVersionArb: fc.Arbitrary<string> = fc.oneof(
  semverStringArb,
  fc.tuple(fc.nat(5), fc.nat(5), fc.nat(5)).map(([a, b, c]) => `${a}.${b}.${c}`)
);

/** Strings `parseSemver` rejects: near-SemVer defects and range-like or empty values. */
export const unparseableFixedVersionArb: fc.Arbitrary<string> = fc.oneof(
  invalidSemverStringArb,
  fc.constantFrom('', 'latest', '>=2.0.0', '1.2', '2.x', ' 1.0.0', '1.0.0 ')
);

/** A vulnerability with a fix: `fixedVersion` is null (1), parseable (2), or unparseable (1). */
export const fixedVulnArb: fc.Arbitrary<Vuln> = fc
  .tuple(
    vulnArb,
    fc.oneof(
      { weight: 1, arbitrary: fc.constant(null) },
      { weight: 2, arbitrary: parseableFixedVersionArb },
      { weight: 1, arbitrary: unparseableFixedVersionArb }
    )
  )
  .map(([v, fixedVersion]) => ({ ...v, hasFix: true, fixedVersion }));

/** A vulnerability without a fix (`fixedVersion` is always null). */
export const unfixedVulnArb: fc.Arbitrary<Vuln> = vulnArb.map((v) => ({
  ...v,
  hasFix: false,
  fixedVersion: null,
}));

/** Either kind; `fixedVersion !== null ⇒ hasFix === true`. */
export const subjectVulnArb: fc.Arbitrary<Vuln> = fc.oneof(fixedVulnArb, unfixedVulnArb);

/** 0..6 vulnerabilities. */
export const subjectVulnsArb: fc.Arbitrary<Vuln[]> = fc.array(subjectVulnArb, { maxLength: 6 });

/** Which of the three `fixedVersion` kinds a vulnerability carries. */
export function fixedVersionKind(v: Vuln): 'null' | 'parseable' | 'unparseable' {
  if (v.fixedVersion === null) return 'null';
  return parseSemver(v.fixedVersion) === null ? 'unparseable' : 'parseable';
}

// ---------------------------------------------------------------------------
// Deprecation messages
// ---------------------------------------------------------------------------

/** Stands for the subject's own name inside a template. */
export const SELF_PLACEHOLDER = '{self}';

const templateNameArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...NAME_POOL) },
  { weight: 1, arbitrary: fc.constant(SELF_PLACEHOLDER) }
);

/** A name as written in a notice: optionally wrapped and versioned. */
const nameTokenArb: fc.Arbitrary<string> = fc
  .tuple(
    templateNameArb,
    fc.constantFrom('', '', '`', "'", '"'),
    fc.constantFrom('', '', '@latest', '@^2.0.0', '@11')
  )
  .map(([name, wrap, version]) => `${wrap}${name}${version}${wrap}`);

/** A phrase in lower, Title, or UPPER case, words joined by one or two spaces. */
const phraseArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...DEPRECATION_PHRASES),
    fc.constantFrom('lower', 'title', 'upper'),
    fc.constantFrom(' ', ' ', '  ')
  )
  .map(([phrase, letterCase, gap]) => {
    const text = phrase.split(' ').join(gap);
    if (letterCase === 'upper') return text.toUpperCase();
    if (letterCase === 'title') return text.charAt(0).toUpperCase() + text.slice(1);
    return text;
  });

const nameListArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: nameTokenArb },
  { weight: 1, arbitrary: fc.tuple(nameTokenArb, nameTokenArb).map(([a, b]) => `${a} or ${b}`) },
  { weight: 1, arbitrary: fc.tuple(nameTokenArb, nameTokenArb).map(([a, b]) => `${a} and ${b}`) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(nameTokenArb, nameTokenArb, nameTokenArb)
      .map(([a, b, c]) => `${a}, ${b} or ${c}`),
  }
);

/** "Please use `sass` or sass-embedded instead." and similar. */
const recommendationArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(
      '',
      'Please ',
      'Deprecated. Please ',
      'This package is no longer maintained; ',
      'Deprecated: '
    ),
    phraseArb,
    nameListArb,
    fc.constantFrom('', '', '.', '!', ')'),
    fc.constantFrom('', ' instead', ' instead.', '. See the migration guide.')
  )
  .map(([lead, phrase, names, punct, tail]) => `${lead}${phrase} ${names}${punct}${tail}`);

/** Notices that name no usable candidate: plain text, negations, and URLs. */
const noCandidateArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    'Deprecated',
    'This package is no longer maintained.',
    'Unsupported. Please upgrade.',
    'request has been deprecated, see https://github.com/request/request/issues/3142'
  ),
  nameTokenArb.map((n) => `Do not use ${n}.`),
  nameTokenArb.map((n) => `Never use ${n}`),
  phraseArb.map((p) => `${p} https://github.com/acme/replacement`),
  phraseArb.map((p) => `${p} www.example.com`)
);

/** A deprecation template; may contain `SELF_PLACEHOLDER`. */
export const deprecationTemplateArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: recommendationArb },
  { weight: 1, arbitrary: noCandidateArb },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.oneof(recommendationArb, noCandidateArb), recommendationArb)
      .map(([a, b]) => `${a} ${b}`),
  }
);

/** Replaces `SELF_PLACEHOLDER` with the subject's own name. */
export function renderDeprecationTemplate(template: string, ownName: string): string {
  return template.split(SELF_PLACEHOLDER).join(ownName);
}

/** A rendered deprecation message for a given own name. */
export function deprecationMessageArb(ownName: string): fc.Arbitrary<string> {
  return deprecationTemplateArb.map((t) => renderDeprecationTemplate(t, ownName));
}

// ---------------------------------------------------------------------------
// Ages (ms before `now`) on either side of STALE_DAYS; `isStale` is `days > 730`.
// ---------------------------------------------------------------------------

const STALE_MS = STALE_DAYS * DAY_MS;

const freshAgeMsArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: -30 * DAY_MS, max: STALE_MS }) },
  { weight: 1, arbitrary: fc.constant(STALE_MS) }
);

const staleAgeMsArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: STALE_MS + 1, max: 3653 * DAY_MS }) },
  { weight: 1, arbitrary: fc.constant(STALE_MS + 1) }
);

// ---------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------

export interface Subject {
  signals: PackageSignals;
  now: Date;
  index: E18eIndex;
}

export interface SubjectArbOptions {
  /** States to draw from (each equally likely). Default: `ALL_STATES`. */
  states?: readonly LifecycleState[];
}

/** How the subject name is chosen; `pick` indexes into the chosen pool. */
interface NameChoice {
  pool: 'mapped' | 'e18e-pool' | 'candidate-pool' | 'unmapped';
  pick: number;
}

const nameChoiceArb: fc.Arbitrary<NameChoice> = fc.record({
  pool: fc.oneof(
    { weight: 6, arbitrary: fc.constant('mapped' as const) },
    { weight: 1, arbitrary: fc.constant('e18e-pool' as const) },
    { weight: 1, arbitrary: fc.constant('candidate-pool' as const) },
    { weight: 1, arbitrary: fc.constant('unmapped' as const) }
  ),
  pick: fc.nat(),
});

function pickFrom(pool: readonly string[], pick: number): string {
  return pool[pick % pool.length] as string;
}

function chooseName(choice: NameChoice, index: E18eIndex): string {
  switch (choice.pool) {
    case 'mapped': {
      const mapped = [...index.mappings.keys()];
      return mapped.length > 0
        ? pickFrom(mapped, choice.pick)
        : pickFrom(E18E_PACKAGE_NAME_POOL, choice.pick);
    }
    case 'e18e-pool':
      return pickFrom(E18E_PACKAGE_NAME_POOL, choice.pick);
    case 'candidate-pool':
      return pickFrom(NAME_POOL, choice.pick);
    case 'unmapped':
      return pickFrom(UNMAPPED_NAMES, choice.pick);
  }
}

/** Parts shared by every state; per-state knobs override the signals that matter. */
interface Common {
  base: { signals: PackageSignals; now: Date };
  index: E18eIndex;
  name: NameChoice;
}

const commonArb: fc.Arbitrary<Common> = fc.record({
  base: signalsAndNowArb,
  index: subjectIndexArb,
  name: nameChoiceArb,
});

/** Signals fields a state builder sets. Ages are ms before `now`; null means no date. */
interface StatePatch {
  deprecatedTemplate: string | null;
  repoStatus: RepoStatus;
  /** `undefined` keeps the base date. */
  lastPublishAgeMs?: number | null;
  lastCommitAgeMs?: number | null;
  weeklyDownloads?: number | null;
  vulns: Vuln[];
}

const nonDeadRepoArb = fc.constantFrom<RepoStatus>('ok', 'unknown', 'missing');

/** A repo `missing` with a stale or null publish date is DEAD, so give it a fresh one. */
function publishForNonDead(repoStatus: RepoStatus, freshAgeMs: number): number | undefined {
  return repoStatus === 'missing' ? freshAgeMs : undefined;
}

function insertAt<T>(items: T[], item: T, position: number): T[] {
  const at = position % (items.length + 1);
  return [...items.slice(0, at), item, ...items.slice(at)];
}

/**
 * DEAD or ZOMBIE: deprecated (weight 3), archived, disabled, or repo missing with a
 * stale or null publish date. Non-deprecation causes keep a message half the time.
 */
function deadPatchArb(state: 'DEAD' | 'ZOMBIE'): fc.Arbitrary<StatePatch> {
  const downloadsArb: fc.Arbitrary<number | null> =
    state === 'ZOMBIE'
      ? fc.oneof(
          { weight: 3, arbitrary: fc.integer({ min: ZOMBIE_DOWNLOADS, max: 10_000_000 }) },
          { weight: 1, arbitrary: fc.constant(ZOMBIE_DOWNLOADS) }
        )
      : fc.oneof(
          { weight: 3, arbitrary: fc.integer({ min: 0, max: ZOMBIE_DOWNLOADS - 1 }) },
          { weight: 1, arbitrary: fc.constant(ZOMBIE_DOWNLOADS - 1) },
          { weight: 1, arbitrary: fc.constant(null) }
        );
  return fc
    .record({
      cause: fc.oneof(
        { weight: 3, arbitrary: fc.constant('deprecated' as const) },
        { weight: 1, arbitrary: fc.constantFrom('archived' as const, 'disabled' as const, 'missing' as const) }
      ),
      template: deprecationTemplateArb,
      keepMessage: fc.boolean(),
      baseRepo: fc.constantFrom<RepoStatus>('ok', 'archived', 'disabled', 'missing', 'unknown'),
      stalePublishAgeMs: fc.option(staleAgeMsArb, { nil: null }),
      weeklyDownloads: downloadsArb,
      vulns: subjectVulnsArb,
    })
    .map((k): StatePatch => {
      switch (k.cause) {
        case 'deprecated':
          return {
            deprecatedTemplate: k.template,
            repoStatus: k.baseRepo,
            weeklyDownloads: k.weeklyDownloads,
            vulns: k.vulns,
          };
        case 'archived':
        case 'disabled':
          return {
            deprecatedTemplate: k.keepMessage ? k.template : null,
            repoStatus: k.cause,
            weeklyDownloads: k.weeklyDownloads,
            vulns: k.vulns,
          };
        case 'missing':
          return {
            deprecatedTemplate: k.keepMessage ? k.template : null,
            repoStatus: 'missing',
            lastPublishAgeMs: k.stalePublishAgeMs,
            weeklyDownloads: k.weeklyDownloads,
            vulns: k.vulns,
          };
      }
    });
}

/** DYING: not dead, and an unfixed vulnerability or vulnerabilities with a stale commit. */
const dyingPatchArb: fc.Arbitrary<StatePatch> = fc
  .record({
    path: fc.constantFrom('unfixed' as const, 'stale-commit' as const),
    repoStatus: nonDeadRepoArb,
    freshPublishAgeMs: freshAgeMsArb,
    staleCommitAgeMs: staleAgeMsArb,
    vulns: subjectVulnsArb,
    unfixed: unfixedVulnArb,
    position: fc.nat(),
    first: subjectVulnArb,
  })
  .map((k): StatePatch => {
    const lastPublishAgeMs = publishForNonDead(k.repoStatus, k.freshPublishAgeMs);
    if (k.path === 'unfixed') {
      return {
        deprecatedTemplate: null,
        repoStatus: k.repoStatus,
        lastPublishAgeMs,
        vulns: insertAt(k.vulns, k.unfixed, k.position),
      };
    }
    return {
      deprecatedTemplate: null,
      repoStatus: k.repoStatus,
      lastPublishAgeMs,
      lastCommitAgeMs: k.staleCommitAgeMs,
      vulns: insertAt(k.vulns, k.first, k.position),
    };
  });

/**
 * ALIVE: not dead, not dying, not dormant. Either the commit is fresh or absent and
 * every vulnerability is fixed, or the commit is stale, there are no
 * vulnerabilities, and the publish date is fresh.
 */
const alivePatchArb: fc.Arbitrary<StatePatch> = fc
  .record({
    staleCommit: fc.boolean(),
    repoStatus: nonDeadRepoArb,
    freshPublishAgeMs: freshAgeMsArb,
    freshCommitAgeMs: fc.option(freshAgeMsArb, { nil: null }),
    staleCommitAgeMs: staleAgeMsArb,
    fixedVulns: fc.array(fixedVulnArb, { maxLength: 6 }),
  })
  .map((k): StatePatch =>
    k.staleCommit
      ? {
          deprecatedTemplate: null,
          repoStatus: k.repoStatus,
          lastPublishAgeMs: k.freshPublishAgeMs,
          lastCommitAgeMs: k.staleCommitAgeMs,
          vulns: [],
        }
      : {
          deprecatedTemplate: null,
          repoStatus: k.repoStatus,
          lastPublishAgeMs: publishForNonDead(k.repoStatus, k.freshPublishAgeMs),
          lastCommitAgeMs: k.freshCommitAgeMs,
          vulns: k.fixedVulns,
        }
  );

/** DORMANT: not deprecated, repo ok or unknown, stale commit, stale or null publish, no vulnerabilities. */
const dormantPatchArb: fc.Arbitrary<StatePatch> = fc
  .record({
    repoStatus: fc.constantFrom<RepoStatus>('ok', 'unknown'),
    publishAgeMs: fc.option(staleAgeMsArb, { nil: null, freq: 4 }),
    commitAgeMs: staleAgeMsArb,
  })
  .map((k): StatePatch => ({
    deprecatedTemplate: null,
    repoStatus: k.repoStatus,
    lastPublishAgeMs: k.publishAgeMs,
    lastCommitAgeMs: k.commitAgeMs,
    vulns: [],
  }));

function patchArbFor(state: LifecycleState): fc.Arbitrary<StatePatch> {
  switch (state) {
    case 'DEAD':
    case 'ZOMBIE':
      return deadPatchArb(state);
    case 'DYING':
      return dyingPatchArb;
    case 'ALIVE':
      return alivePatchArb;
    case 'DORMANT':
      return dormantPatchArb;
  }
}

function buildSubject(common: Common, patch: StatePatch, expected: LifecycleState): Subject {
  const { now, signals: base } = common.base;
  const name = chooseName(common.name, common.index);
  const at = (ageMs: number | null | undefined, fallback: Date | null): Date | null =>
    ageMs === undefined ? fallback : ageMs === null ? null : new Date(now.getTime() - ageMs);
  const signals: PackageSignals = {
    ...base,
    name,
    deprecatedMessage:
      patch.deprecatedTemplate === null
        ? null
        : renderDeprecationTemplate(patch.deprecatedTemplate, name),
    repoStatus: patch.repoStatus,
    lastPublishAt: at(patch.lastPublishAgeMs, base.lastPublishAt),
    lastCommitAt: at(patch.lastCommitAgeMs, base.lastCommitAt),
    weeklyDownloads:
      patch.weeklyDownloads === undefined ? base.weeklyDownloads : patch.weeklyDownloads,
    vulns: patch.vulns,
    e18e: lookupE18e(common.index, name),
  };
  const actual = classify(signals, now).state;
  if (actual !== expected) {
    throw new Error(
      `prescriber arbitraries: built a ${expected} subject that classifies as ${actual}`
    );
  }
  return { signals, now, index: common.index };
}

function subjectForStateArb(state: LifecycleState): fc.Arbitrary<Subject> {
  return fc
    .tuple(commonArb, patchArbFor(state))
    .map(([common, patch]) => buildSubject(common, patch, state));
}

/** Subjects whose state is drawn uniformly from `options.states` (default: all five). */
export function makeSubjectArb(options: SubjectArbOptions = {}): fc.Arbitrary<Subject> {
  const states = options.states ?? ALL_STATES;
  if (states.length === 0) throw new Error('makeSubjectArb: states must not be empty');
  return fc.oneof(...states.map(subjectForStateArb));
}

/** Any of the five lifecycle states. */
export const subjectArb: fc.Arbitrary<Subject> = makeSubjectArb();

/** Always DEAD, ZOMBIE, or DYING. */
export const eligibleSubjectArb: fc.Arbitrary<Subject> = makeSubjectArb({ states: ELIGIBLE });

/** Always ALIVE or DORMANT. */
export const healthySubjectArb: fc.Arbitrary<Subject> = makeSubjectArb({ states: HEALTHY_STATES });

// ---------------------------------------------------------------------------
// Fetcher scenarios
// ---------------------------------------------------------------------------

/** A Candidate_Fetcher answer for one name; `missing` means the map has no key for it. */
export type ScenarioLookup = CandidateLookup | { status: 'missing' };

/** How the fake fetcher answers: a map, a synchronous throw, or a rejected promise. */
export type FetcherMode = 'map' | 'throw' | 'reject';

export interface FetcherScenario {
  mode: FetcherMode;
  /** One entry per `NAME_POOL` name. Used only in `map` mode. */
  lookups: Readonly<Record<string, ScenarioLookup>>;
  /** Message of the error thrown (`throw`) or rejected (`reject`). */
  errorMessage: string;
}

const fetcherErrorMessageArb: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      'npm registry returned 500 Internal Server Error',
      'Request timed out after 10000ms',
      'no latest version',
      'fetch failed'
    ),
  },
  { weight: 1, arbitrary: fc.string({ minLength: 1, maxLength: 40 }) }
);

/** Signals forced DEAD or ZOMBIE: deprecated, archived, or both. */
function deadFoundSignalsArb(now: Date): fc.Arbitrary<PackageSignals> {
  return fc
    .tuple(
      signalsArb(now),
      fc.constantFrom('deprecated' as const, 'archived' as const, 'both' as const),
      fc.string({ minLength: 1, maxLength: 80 })
    )
    .map(([s, cause, message]) => ({
      ...s,
      deprecatedMessage: cause === 'archived' ? s.deprecatedMessage : message,
      repoStatus: cause === 'deprecated' ? s.repoStatus : 'archived',
    }));
}

/** Signals forced not DEAD or ZOMBIE: no deprecation and repo `ok` or `unknown`. */
function liveFoundSignalsArb(now: Date): fc.Arbitrary<PackageSignals> {
  return fc
    .tuple(signalsArb(now), fc.constantFrom<RepoStatus>('ok', 'unknown'))
    .map(([s, repoStatus]) => ({ ...s, deprecatedMessage: null, repoStatus }));
}

function foundLookupArb(name: string, now: Date): fc.Arbitrary<ScenarioLookup> {
  return fc
    .oneof(
      { weight: 2, arbitrary: deadFoundSignalsArb(now) },
      { weight: 2, arbitrary: liveFoundSignalsArb(now) },
      { weight: 1, arbitrary: signalsArb(now) }
    )
    .map((signals): ScenarioLookup => ({ status: 'found', signals: { ...signals, name } }));
}

function scenarioLookupArb(name: string, now: Date): fc.Arbitrary<ScenarioLookup> {
  return fc.oneof(
    { weight: 4, arbitrary: foundLookupArb(name, now) },
    { weight: 1, arbitrary: fc.constant<ScenarioLookup>({ status: 'not-found' }) },
    {
      weight: 1,
      arbitrary: fetcherErrorMessageArb.map(
        (message): ScenarioLookup => ({ status: 'error', message })
      ),
    },
    { weight: 1, arbitrary: fc.constant<ScenarioLookup>({ status: 'missing' }) }
  );
}

const fetcherModeArb: fc.Arbitrary<FetcherMode> = fc.oneof(
  { weight: 6, arbitrary: fc.constant('map' as const) },
  { weight: 1, arbitrary: fc.constant('throw' as const) },
  { weight: 1, arbitrary: fc.constant('reject' as const) }
);

/**
 * A fetcher scenario for candidates classified at `now`. Pass the subject's
 * `now` so subject and candidates share one evaluation time.
 */
export function fetcherScenarioArb(now: Date): fc.Arbitrary<FetcherScenario> {
  return fc
    .record({
      mode: fetcherModeArb,
      lookups: fc.tuple(...NAME_POOL.map((name) => scenarioLookupArb(name, now))),
      errorMessage: fetcherErrorMessageArb,
    })
    .map(({ mode, lookups, errorMessage }) => ({
      mode,
      lookups: Object.fromEntries(NAME_POOL.map((name, i) => [name, lookups[i]])) as Record<
        string,
        ScenarioLookup
      >,
      errorMessage,
    }));
}

/** The scenario's answer for `name`; `missing` for names outside `NAME_POOL`. */
export function scenarioLookup(scenario: FetcherScenario, name: string): ScenarioLookup {
  return Object.prototype.hasOwnProperty.call(scenario.lookups, name)
    ? (scenario.lookups[name] as ScenarioLookup)
    : { status: 'missing' };
}

/** A `CandidateFetcher` that records a copy of each call's names, in call order. */
export interface RecordingFetcher extends CandidateFetcher {
  readonly calls: readonly (readonly string[])[];
}

/** A fake `CandidateFetcher` that answers per `scenario` and records its calls. */
export function fakeFetcher(scenario: FetcherScenario): RecordingFetcher {
  const calls: string[][] = [];
  return {
    calls,
    lookup(names: readonly string[]): Promise<ReadonlyMap<string, CandidateLookup>> {
      calls.push([...names]);
      if (scenario.mode === 'throw') throw new Error(scenario.errorMessage);
      if (scenario.mode === 'reject') return Promise.reject(new Error(scenario.errorMessage));
      const result = new Map<string, CandidateLookup>();
      for (const name of names) {
        const lookup = scenarioLookup(scenario, name);
        if (lookup.status !== 'missing') result.set(name, lookup);
      }
      return Promise.resolve(result);
    },
  };
}
