/**
 * e18e module-replacements parser.
 *
 * Pure: turns the three raw manifests (passed in as arguments) into a
 * normalized, read-only index and answers lookups against it. Loading the
 * installed manifests is the job of `fetcher.ts`.
 */

import type {
  EngineConstraint as RawEngineConstraint,
  ManifestModule,
  ModuleReplacement,
} from 'module-replacements';
import { resolveDocUrl } from 'module-replacements/dist/util.js';
import type { PackageSignals } from '../../types.js';

export type E18eManifestName = 'preferred' | 'native' | 'micro-utilities';

export interface E18eRawManifests {
  preferred: ManifestModule;
  native: ManifestModule;
  microUtilities: ManifestModule;
}

/**
 * Engine constraint with absent bounds normalized to null.
 * Same shape as the `EngineConstraint` that the prescriber spec adds to
 * `types.ts` (task 5.1); kept local until that type lands.
 */
export interface EngineConstraint {
  engine: string;
  minVersion: string | null;
  maxVersion: string | null;
}

export type E18eEntry =
  | { type: 'documented'; id: string; replacementModule: string; docsUrl: string | null }
  | {
      type: 'native';
      id: string;
      description: string | null;
      docsUrl: string | null;
      engines: EngineConstraint[];
    }
  | { type: 'removal'; id: string; description: string; docsUrl: string | null }
  | {
      type: 'simple';
      id: string;
      description: string;
      example: string | null;
      docsUrl: string | null;
    };

export interface E18eMapping {
  packageName: string;
  manifest: E18eManifestName;
  /** Resolved mapping URL (e18e page), if any. */
  docsUrl: string | null;
  /** Resolved IDs in manifest order (feeds PackageSignals.e18e). */
  replacementIds: string[];
  /** Same order as replacementIds. */
  entries: E18eEntry[];
}

export interface E18eIndex {
  readonly mappings: ReadonlyMap<string, E18eMapping>;
}

const SIGNAL_KIND: Record<E18eManifestName, NonNullable<PackageSignals['e18e']>['kind']> = {
  preferred: 'preferred',
  native: 'native',
  'micro-utilities': 'micro',
};

function normalizeEngines(engines: RawEngineConstraint[] | undefined): EngineConstraint[] {
  if (!Array.isArray(engines)) return [];
  return engines.map((e) => ({
    engine: e.engine,
    minVersion: e.minVersion ?? null,
    maxVersion: e.maxVersion ?? null,
  }));
}

/** Converts one raw replacement entry, or returns null for an unknown type. */
function toEntry(raw: ModuleReplacement): E18eEntry | null {
  const docsUrl = resolveDocUrl(raw.url);
  // The raw type is a closed union in the typings, but the data may grow new
  // types; compare as a string so unknown types are skipped at runtime.
  const type: string = raw.type;
  switch (type) {
    case 'documented': {
      const r = raw as Extract<ModuleReplacement, { type: 'documented' }>;
      return { type: 'documented', id: r.id, replacementModule: r.replacementModule, docsUrl };
    }
    case 'native': {
      const r = raw as Extract<ModuleReplacement, { type: 'native' }>;
      return {
        type: 'native',
        id: r.id,
        description: r.description ?? null,
        docsUrl,
        engines: normalizeEngines(r.engines),
      };
    }
    case 'removal': {
      const r = raw as Extract<ModuleReplacement, { type: 'removal' }>;
      return { type: 'removal', id: r.id, description: r.description, docsUrl };
    }
    case 'simple': {
      const r = raw as Extract<ModuleReplacement, { type: 'simple' }>;
      return {
        type: 'simple',
        id: r.id,
        description: r.description,
        example: r.example ?? null,
        docsUrl,
      };
    }
    default:
      return null;
  }
}

/**
 * Builds the index. Manifests are walked in the order preferred, native,
 * micro-utilities; the first manifest that maps a package name wins.
 * Replacement IDs resolve only in the owning manifest's table; dangling IDs
 * and entries of unknown type are skipped.
 */
export function buildE18eIndex(raw: E18eRawManifests): E18eIndex {
  const ordered: [E18eManifestName, ManifestModule][] = [
    ['preferred', raw.preferred],
    ['native', raw.native],
    ['micro-utilities', raw.microUtilities],
  ];
  const mappings = new Map<string, E18eMapping>();

  for (const [manifest, module] of ordered) {
    const table = module.replacements;
    for (const [packageName, mapping] of Object.entries(module.mappings)) {
      if (mappings.has(packageName)) continue;

      const replacementIds: string[] = [];
      const entries: E18eEntry[] = [];
      for (const id of mapping.replacements) {
        if (!Object.prototype.hasOwnProperty.call(table, id)) continue;
        const rawEntry = table[id];
        if (rawEntry === undefined) continue;
        const entry = toEntry(rawEntry);
        if (entry === null) continue;
        replacementIds.push(id);
        entries.push(entry);
      }

      mappings.set(packageName, {
        packageName,
        manifest,
        docsUrl: resolveDocUrl(mapping.url),
        replacementIds,
        entries,
      });
    }
  }

  return { mappings };
}

/** The PackageSignals.e18e value for a package, or null. */
export function lookupE18e(index: E18eIndex, packageName: string): PackageSignals['e18e'] {
  const mapping = index.mappings.get(packageName);
  if (mapping === undefined) return null;
  return { kind: SIGNAL_KIND[mapping.manifest], replacements: [...mapping.replacementIds] };
}

/** The resolved mapping (entries, docs URLs) for a package, or null. */
export function getE18eMapping(index: E18eIndex, packageName: string): E18eMapping | null {
  return index.mappings.get(packageName) ?? null;
}

const NAME_PART = /^[a-z0-9\-._~]+$/;
const MAX_NAME_LENGTH = 214;

function isValidNamePart(part: string): boolean {
  return NAME_PART.test(part) && !part.startsWith('.') && !part.startsWith('_');
}

/**
 * True for names that satisfy the npm rules for new package names:
 * 1 to 214 characters, lowercase, URL-safe (`a-z0-9-._~`), no leading `.` or
 * `_` in the name or scope, optionally `@scope/name`.
 */
export function isValidNpmName(name: string): boolean {
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) return false;
  if (name.startsWith('@')) {
    const slash = name.indexOf('/');
    if (slash === -1) return false;
    const scope = name.slice(1, slash);
    const pkg = name.slice(slash + 1);
    return isValidNamePart(scope) && isValidNamePart(pkg);
  }
  return isValidNamePart(name);
}
