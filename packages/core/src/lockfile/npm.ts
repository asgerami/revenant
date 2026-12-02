// package-lock.json parser

interface NpmLockfile {
  lockfileVersion: number;
  dependencies?: {
    [name: string]: {
      version: string;
    };
  };
  packages?: {
    [key: string]: {
      version?: string;
    };
  };
}

export function parseNpmLockfile(content: string): Map<string, string> {
  const versions = new Map<string, string>();

  try {
    const lockfile = JSON.parse(content) as NpmLockfile;

    // v2+ format uses packages
    if (lockfile.packages) {
      for (const [key, data] of Object.entries(lockfile.packages)) {
        if (!data.version) continue;

        // Extract package name from key
        // "" = root package, skip
        // "node_modules/foo" = foo
        // "node_modules/@scope/pkg" = @scope/pkg
        if (key === '') continue;

        const name = key.replace(/^node_modules\//, '');
        versions.set(name, data.version);
      }
    }

    // v1 format uses dependencies
    if (lockfile.dependencies) {
      for (const [name, data] of Object.entries(lockfile.dependencies)) {
        if (data.version) {
          versions.set(name, data.version);
        }
      }
    }
  } catch (error) {
    console.warn('Failed to parse package-lock.json:', error);
  }

  return versions;
}

// ---- Selector-aware resolution ----
import type { DirectLockfileResolver } from './index.js';
import { lockError, mismatch, verifyLocked } from './shared.js';

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createNpmResolver(content: string): DirectLockfileResolver {
  let packages: Record<string, unknown> | undefined;
  let root: Record<string, unknown> | undefined;
  let failure: { code: string; message: string } | undefined;
  try {
    const doc: unknown = JSON.parse(content);
    if (!isObj(doc)) {
      failure = { code: 'malformed-lockfile', message: 'package-lock.json is not an object.' };
    } else if (doc['lockfileVersion'] !== 2 && doc['lockfileVersion'] !== 3) {
      failure = {
        code: 'unsupported-lockfile',
        message: 'Only package-lock.json lockfileVersion 2 or 3 is supported.',
      };
    } else if (!isObj(doc['packages']) || !isObj(doc['packages'][''])) {
      failure = { code: 'malformed-lockfile', message: 'package-lock.json root package is missing or malformed.' };
    } else {
      packages = doc['packages'];
      root = packages[''] as Record<string, unknown>;
    }
  } catch {
    failure = { code: 'malformed-lockfile', message: 'package-lock.json is not valid JSON.' };
  }
  return {
    resolve({ name, range, kind }) {
      if (failure) return lockError(failure.code, failure.message);
      if (!packages || !root) return lockError('malformed-lockfile', 'package-lock.json is malformed.');
      const prod = root['dependencies'] ?? {};
      const dev = root['devDependencies'] ?? {};
      if (!isObj(prod) || !isObj(dev)) {
        return lockError('malformed-lockfile', 'package-lock.json root dependency sections are malformed.');
      }
      const declared = (kind === 'prod' ? prod : dev)[name];
      if (typeof declared !== 'string') {
        return lockError(
          'lockfile-range-mismatch',
          `package-lock.json root does not declare ${name} as ${kind === 'prod' ? 'a dependency' : 'a devDependency'}.`
        );
      }
      if (declared !== range) return mismatch(name, range, declared);
      const entry = packages[`node_modules/${name}`];
      if (entry === undefined) return { status: 'absent' };
      if (!isObj(entry) || typeof entry['version'] !== 'string') {
        return lockError('malformed-lockfile', `package-lock.json entry for ${name} has no version.`);
      }
      return verifyLocked(name, range, entry['version']);
    },
  };
}
