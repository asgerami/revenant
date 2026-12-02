// pnpm-lock.yaml parser

import * as yaml from 'yaml';

interface PnpmLockfile {
  lockfileVersion: string | number;
  packages?: {
    [key: string]: {
      version?: string;
    };
  };
  dependencies?: {
    [name: string]: {
      version: string;
      specifier?: string;
    };
  };
  devDependencies?: {
    [name: string]: {
      version: string;
      specifier?: string;
    };
  };
}

export function parsePnpmLockfile(content: string): Map<string, string> {
  const versions = new Map<string, string>();

  try {
    const lockfile = yaml.parse(content) as PnpmLockfile;

    // Try new format first (v6+)
    if (lockfile.dependencies) {
      for (const [name, data] of Object.entries(lockfile.dependencies)) {
        const version = cleanVersion(data.version);
        if (version) {
          versions.set(name, version);
        }
      }
    }

    if (lockfile.devDependencies) {
      for (const [name, data] of Object.entries(lockfile.devDependencies)) {
        const version = cleanVersion(data.version);
        if (version) {
          versions.set(name, version);
        }
      }
    }

    // Fallback to packages (older format)
    if (lockfile.packages && versions.size === 0) {
      for (const [key, data] of Object.entries(lockfile.packages)) {
        // Match patterns like:
        // /lodash@4.17.21
        // /@types/node@20.11.0
        const unscopedMatch = key.match(/\/([^@/][^/]*)@(.+)$/);
        const scopedMatch = key.match(/\/((@[^/]+\/[^/]+))@(.+)$/);
        
        const match = scopedMatch || unscopedMatch;
        if (match && match[1] && data.version) {
          const name = match[1];
          const version = cleanVersion(data.version);
          if (version) {
            versions.set(name, version);
          }
        }
      }
    }
  } catch (error) {
    console.warn('Failed to parse pnpm-lock.yaml:', error);
  }

  return versions;
}

function cleanVersion(version: string): string {
  // Remove pnpm-specific prefixes like "link:" or "file:"
  if (version.startsWith('link:') || version.startsWith('file:')) {
    return '';
  }

  // Extract version from formats like "1.2.3(react@18.0.0)"
  const match = version.match(/^([0-9][^(]+)/);
  return match && match[1] ? match[1] : version;
}

// ---- Selector-aware resolution ----
import type { DirectLockfileResolver } from './index.js';
import { lockError, mismatch, verifyLocked } from './shared.js';
import type { DependencyKind } from './shared.js';

type Section = Record<string, unknown>;
interface PnpmDirects {
  prod: Section;
  dev: Section;
  /** v5 style: separate specifier map, direct values are plain version strings. */
  specifiers?: Section;
}

function isRecord(value: unknown): value is Section {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripPeerSuffix(version: string): string {
  const paren = version.indexOf('(');
  const base = paren === -1 ? version : version.slice(0, paren);
  const underscore = base.indexOf('_');
  return underscore === -1 ? base : base.slice(0, underscore);
}

function readDirects(content: string): PnpmDirects | { error: string } {
  let doc: unknown;
  try {
    doc = yaml.parse(content);
  } catch {
    return { error: 'pnpm-lock.yaml is not valid YAML.' };
  }
  if (!isRecord(doc)) return { error: 'pnpm-lock.yaml is not a mapping.' };
  if (doc['importers'] !== undefined) {
    const importers = doc['importers'];
    if (!isRecord(importers)) return { error: 'pnpm-lock.yaml importers is malformed.' };
    const root = importers['.'];
    if (root === undefined) return { prod: {}, dev: {} };
    if (!isRecord(root)) return { error: 'pnpm-lock.yaml root importer is malformed.' };
    const prod = root['dependencies'] ?? {};
    const dev = root['devDependencies'] ?? {};
    if (!isRecord(prod) || !isRecord(dev)) return { error: 'pnpm-lock.yaml root importer sections are malformed.' };
    return { prod, dev };
  }
  // Legacy single-project lockfile: direct maps live at the top level (unambiguous only here).
  const prod = doc['dependencies'] ?? {};
  const dev = doc['devDependencies'] ?? {};
  if (!isRecord(prod) || !isRecord(dev)) return { error: 'pnpm-lock.yaml dependency sections are malformed.' };
  const specifiers = doc['specifiers'];
  if (specifiers !== undefined && !isRecord(specifiers)) return { error: 'pnpm-lock.yaml specifiers is malformed.' };
  return specifiers === undefined ? { prod, dev } : { prod, dev, specifiers };
}

export function createPnpmResolver(content: string): DirectLockfileResolver {
  const directs = readDirects(content);
  return {
    resolve({ name, range, kind }) {
      if ('error' in directs) return lockError('malformed-lockfile', directs.error);
      const other: DependencyKind = kind === 'prod' ? 'dev' : 'prod';
      const entry = directs[kind][name];
      if (entry === undefined) {
        if (directs[other][name] !== undefined) {
          return lockError(
            'lockfile-range-mismatch',
            `Lockfile lists ${name} under a different dependency kind than package.json.`
          );
        }
        return { status: 'absent' };
      }
      let specifier: unknown;
      let version: unknown;
      if (typeof entry === 'string') {
        // Only the v5 layout (separate specifiers map) is unambiguous for string values.
        if (directs.specifiers === undefined) {
          return lockError('malformed-lockfile', `pnpm entry for ${name} has no specifier.`);
        }
        specifier = directs.specifiers[name];
        version = entry;
      } else if (isRecord(entry)) {
        specifier = entry['specifier'];
        version = entry['version'];
      } else {
        return lockError('malformed-lockfile', `pnpm entry for ${name} is malformed.`);
      }
      if (typeof specifier !== 'string' || typeof version !== 'string') {
        return lockError('malformed-lockfile', `pnpm entry for ${name} is missing specifier or version.`);
      }
      if (specifier !== range) return mismatch(name, range, `${specifier}`);
      return verifyLocked(name, range, stripPeerSuffix(version));
    },
  };
}
