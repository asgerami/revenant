/**
 * fast-check generators for raw e18e manifests (test-only).
 *
 * The generators draw package names and replacement IDs from small shared
 * pools, so that across the three manifests:
 * - the same package name is mapped by more than one manifest,
 * - the same replacement ID exists in more than one table with different contents,
 * - mappings reference IDs missing from their own table (dangling IDs),
 *   including IDs that exist only in another manifest's table,
 * - mappings reference prototype names (`toString`, `constructor`, `__proto__`, …)
 *   that are sometimes own keys of the table and sometimes only inherited,
 * - entries have unknown `type` values,
 * - `documented` entries name `node:` modules and uppercase (non-npm) modules,
 * - URLs take every form: absent, `mdn`, `node`, `e18e` descriptors, and absolute strings.
 *
 * Every object is built with a normal prototype (`noNullPrototype`), and every
 * table or mapping key, including `__proto__`, is an own enumerable property.
 *
 * Stable exports (used by the prescriber's e18e translation property, task 6.2):
 * `rawManifestsArb`, `makeRawManifestsArb`, `RawManifestsArbOptions`, the pools,
 * `knownUrlArb`, and `rawReplacementBodyArb`.
 */

import fc from 'fast-check';
import type {
  KnownUrl,
  ManifestModule,
  ModuleReplacement,
  ModuleReplacementMapping,
} from 'module-replacements';
import type { E18eRawManifests } from './parser.js';

/** Keys that exist on Object.prototype; a table must not resolve them unless they are own keys. */
export const PROTOTYPE_KEYS: readonly string[] = [
  'toString',
  'constructor',
  '__proto__',
  'hasOwnProperty',
  'valueOf',
];

/** Package names mapped by the generated manifests (shared across manifests). */
export const E18E_PACKAGE_NAME_POOL: readonly string[] = [
  'request',
  'moment',
  'left-pad',
  'is-number',
  'object-assign',
  'es6-shim',
  '@scope/legacy',
  'constructor',
  'toString',
  '__proto__',
];

/** Replacement IDs used in tables and mappings (shared across manifests). */
export const E18E_REPLACEMENT_ID_POOL: readonly string[] = [
  'fetch',
  'ofetch',
  'ky',
  'Object.assign',
  'snippet::is-number',
  'es6-shim',
  'node:fs',
  ...PROTOTYPE_KEYS,
];

/**
 * `replacementModule` values for `documented` entries: valid npm names
 * (including one that does not exist on npm, `day.js`), `node:` built-ins,
 * uppercase non-npm names, and names from the package pool.
 */
export const DOCUMENTED_MODULE_POOL: readonly string[] = [
  'ofetch',
  'ky',
  'dayjs',
  'day.js',
  'date-fns',
  '@npmcli/fs',
  'node:fs',
  'node:path',
  'Teleport',
  'Day.JS',
  'request',
  'moment',
];

/** Entry `type` values the parser does not know. */
export const UNKNOWN_ENTRY_TYPES: readonly string[] = ['mystery', 'module', 'Documented', ''];

/** Every URL form, or `undefined` for "no URL". */
export const knownUrlArb: fc.Arbitrary<KnownUrl | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.record(
    {
      type: fc.constantFrom('mdn' as const, 'node' as const, 'e18e' as const),
      id: fc.constantFrom('Web/API/Fetch_API', 'api/fs.html', 'fetch', 'read-pkg', 'a/b'),
    },
    { noNullPrototype: true }
  ),
  fc
    .tuple(
      fc.constantFrom('https://bun.com/docs/', 'https://docs.deno.com/', 'https://example.com/'),
      fc.stringMatching(/^[a-z0-9/_-]{0,12}$/)
    )
    .map(([base, path]) => base + path)
);

const textArb = fc.string({ maxLength: 16 });

const engineArb = fc.record(
  {
    engine: fc.constantFrom('nodejs', 'chrome', 'bun', 'deno'),
    minVersion: fc.constantFrom('1.0.0', '18.0.0', '20.10.0'),
    maxVersion: fc.constantFrom('2.0.0', '99.0.0'),
  },
  { requiredKeys: ['engine'], noNullPrototype: true }
);

/** Omits keys whose value is undefined, so optional fields are absent as in JSON. */
function withoutUndefined<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as T;
}

/**
 * A raw replacement entry without its `id` (the table key is added by the
 * manifest generator). Includes all four known types and unknown types.
 */
export const rawReplacementBodyArb: fc.Arbitrary<Omit<ModuleReplacement, 'id'>> = fc.oneof(
  fc
    .record(
      {
        type: fc.constant('documented' as const),
        replacementModule: fc.constantFrom(...DOCUMENTED_MODULE_POOL),
        url: knownUrlArb,
      },
      { noNullPrototype: true }
    )
    .map(withoutUndefined),
  fc
    .record(
      {
        type: fc.constant('native' as const),
        url: knownUrlArb,
        description: fc.option(textArb, { nil: undefined }),
        engines: fc.option(fc.array(engineArb, { maxLength: 3 }), { nil: undefined }),
      },
      { noNullPrototype: true }
    )
    .map(withoutUndefined) as fc.Arbitrary<Omit<ModuleReplacement, 'id'>>,
  fc
    .record(
      { type: fc.constant('removal' as const), description: textArb, url: knownUrlArb },
      { noNullPrototype: true }
    )
    .map(withoutUndefined),
  fc
    .record(
      {
        type: fc.constant('simple' as const),
        description: textArb,
        example: fc.option(textArb, { nil: undefined }),
        url: knownUrlArb,
      },
      { noNullPrototype: true }
    )
    .map(withoutUndefined),
  fc
    .record(
      { type: fc.constantFrom(...UNKNOWN_ENTRY_TYPES), description: textArb, url: knownUrlArb },
      { noNullPrototype: true }
    )
    .map((r) => withoutUndefined(r) as unknown as Omit<ModuleReplacement, 'id'>)
);

/** Builds an object whose keys (including `__proto__`) are all own enumerable properties. */
function ownRecord<V>(pairs: readonly (readonly [string, V])[]): Record<string, V> {
  const out: Record<string, V> = {};
  for (const [key, value] of pairs) {
    Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

export interface RawManifestsArbOptions {
  /** Names the mappings are drawn from. Default: E18E_PACKAGE_NAME_POOL. */
  packageNames?: readonly string[];
  /** Replacement IDs for tables and mappings. Default: E18E_REPLACEMENT_ID_POOL. */
  replacementIds?: readonly string[];
  /** Maximum mappings per manifest. Default: 6. */
  maxMappings?: number;
}

function manifestArb(names: readonly string[], ids: readonly string[], maxMappings: number) {
  const tableArb = fc
    .uniqueArray(fc.tuple(fc.constantFrom(...ids), rawReplacementBodyArb), {
      selector: ([id]) => id,
      maxLength: Math.min(ids.length, 8),
    })
    .map((pairs) =>
      ownRecord(pairs.map(([id, body]) => [id, { id, ...body } as ModuleReplacement] as const))
    );

  const mappingsArb = fc
    .uniqueArray(
      fc.tuple(
        fc.constantFrom(...names),
        fc.array(fc.constantFrom(...ids), { maxLength: 5 }),
        knownUrlArb
      ),
      { selector: ([name]) => name, maxLength: Math.min(names.length, maxMappings) }
    )
    .map((pairs) =>
      ownRecord(
        pairs.map(
          ([name, replacements, url]) =>
            [
              name,
              withoutUndefined<ModuleReplacementMapping>({
                type: 'module',
                moduleName: name,
                replacements,
                url,
              }),
            ] as const
        )
      )
    );

  return fc
    .tuple(mappingsArb, tableArb)
    .map(([mappings, replacements]): ManifestModule => ({ mappings, replacements }));
}

/** Raw manifests generator with configurable pools. */
export function makeRawManifestsArb(
  options: RawManifestsArbOptions = {}
): fc.Arbitrary<E18eRawManifests> {
  const names = options.packageNames ?? E18E_PACKAGE_NAME_POOL;
  const ids = options.replacementIds ?? E18E_REPLACEMENT_ID_POOL;
  const max = options.maxMappings ?? 6;
  return fc
    .tuple(manifestArb(names, ids, max), manifestArb(names, ids, max), manifestArb(names, ids, max))
    .map(([preferred, native, microUtilities]) => ({ preferred, native, microUtilities }));
}

/** Three raw manifests over the default pools. */
export const rawManifestsArb: fc.Arbitrary<E18eRawManifests> = makeRawManifestsArb();
