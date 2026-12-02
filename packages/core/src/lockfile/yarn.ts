// yarn.lock parser

export function parseYarnLockfile(content: string): Map<string, string> {
  const versions = new Map<string, string>();

  try {
    const lines = content.split('\n');
    let currentPackage: string | null = null;

    for (const line of lines) {
      // Package entry: "name@range", "@scope/name@range", or "name@npm:version"
      // Handle both quoted and unquoted forms
      if (!line.startsWith('  ') && line.includes('@')) {
        // Try to extract package name - handle scoped and unscoped packages
        const quotedScopedMatch = line.match(/^"(@[^/]+\/[^@"]+)@/);
        const quotedUnscopedMatch = line.match(/^"([^@"]+)@/);
        const unscopedMatch = line.match(/^([^@\s]+)@/);
        
        if (quotedScopedMatch && quotedScopedMatch[1]) {
          currentPackage = quotedScopedMatch[1];
        } else if (quotedUnscopedMatch && quotedUnscopedMatch[1]) {
          currentPackage = quotedUnscopedMatch[1];
        } else if (unscopedMatch && unscopedMatch[1] && !unscopedMatch[1].includes(' ')) {
          currentPackage = unscopedMatch[1];
        }
      }

      // Version line: "  version "1.2.3""
      if (currentPackage && line.trim().startsWith('version ')) {
        const versionMatch = line.match(/version\s+"?([^"\s]+)"?/);
        if (versionMatch && versionMatch[1]) {
          versions.set(currentPackage, versionMatch[1]);
          currentPackage = null;
        }
      }
    }
  } catch (error) {
    console.warn('Failed to parse yarn.lock:', error);
  }

  return versions;
}

// ---- Selector-aware resolution (Yarn Classic) ----
import type { DirectLockfileResolver } from './index.js';
import { lockError, verifyLocked } from './shared.js';

const BERRY_MARKER = /^(?:\uFEFF)?__metadata:/m;

/** Maps each exact selector (e.g. `@scope/pkg@^1.0.0`) to the versions of the entries that list it. */
function parseSelectors(content: string): Map<string, string[]> | undefined {
  const selectors = new Map<string, string[]>();
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let current: string[] | undefined;
  let sawHeader = false;
  const flush = (headers: string[], version: string | undefined): boolean => {
    if (version === undefined) return false;
    for (const selector of headers) {
      const list = selectors.get(selector) ?? [];
      list.push(version);
      selectors.set(selector, list);
    }
    return true;
  };
  let version: string | undefined;
  for (const line of lines) {
    if (line.trim() === '' || line.startsWith('#')) continue;
    if (!line.startsWith(' ')) {
      if (current && !flush(current, version)) return undefined;
      if (!line.endsWith(':')) return undefined;
      current = line
        .slice(0, -1)
        .split(',')
        .map((part) => part.trim().replace(/^"(.*)"$/, '$1'));
      if (current.some((s) => s.indexOf('@', 1) === -1)) return undefined;
      version = undefined;
      sawHeader = true;
    } else if (current) {
      const m = /^ {2}version:?\s+"?([^"\s]+)"?\s*$/.exec(line);
      if (m?.[1]) version = m[1];
    } else {
      return undefined;
    }
  }
  if (current && !flush(current, version)) return undefined;
  return sawHeader || content.trim() === '' ? selectors : undefined;
}

export function createYarnClassicResolver(content: string): DirectLockfileResolver {
  if (BERRY_MARKER.test(content)) return createYarnBerryResolver();
  const selectors = parseSelectors(content);
  return {
    resolve({ name, range }) {
      if (!selectors) return lockError('malformed-lockfile', 'yarn.lock is malformed.');
      const versions = selectors.get(`${name}@${range}`);
      if (!versions) return { status: 'absent' };
      if (new Set(versions).size > 1) {
        return lockError('malformed-lockfile', `yarn.lock lists conflicting versions for ${name}@${range}.`);
      }
      return verifyLocked(name, range, versions[0] as string);
    },
  };
}

export function createYarnBerryResolver(): DirectLockfileResolver {
  return {
    resolve: () =>
      lockError('unsupported-yarn-berry', 'Yarn Berry lockfiles are not supported; use Yarn Classic, npm, or pnpm.'),
  };
}
