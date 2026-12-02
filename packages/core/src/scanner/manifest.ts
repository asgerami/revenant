import type { PartialDependencyIdentity, ScanWarning } from '../types.js';
import { ScanManifestError, createScanWarning } from './errors.js';

export interface ManifestDependencyInput {
  name: string;
  range: string;
  kind: 'prod' | 'dev';
  warnings: ScanWarning[];
}

export interface ManifestDependencyIssue {
  dependency: PartialDependencyIdentity;
  code: 'invalid-package-name' | 'invalid-dependency-value';
  message: string;
}

export interface ParsedPackageManifest {
  dependencies: ManifestDependencyInput[];
  issues: ManifestDependencyIssue[];
  warnings: ScanWarning[];
  hasWorkspaces: boolean;
  ignoredOptionalCount: number;
  ignoredPeerCount: number;
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._~-]*$/u;

/** Scanner grammar for npm package names (legacy uppercase accepted). */
export function isScannableNpmName(name: unknown): name is string {
  if (typeof name !== 'string' || name.length < 1 || name.length > 214) return false;
  const parts = name.split('/');
  if (name.startsWith('@')) {
    if (parts.length !== 2) return false;
    const scope = (parts[0] as string).slice(1);
    return SEGMENT.test(scope) && SEGMENT.test(parts[1] as string);
  }
  return parts.length === 1 && SEGMENT.test(name);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function section(root: Record<string, unknown>, key: string): Record<string, unknown> {
  if (!Object.prototype.hasOwnProperty.call(root, key) || root[key] === undefined) return {};
  const value = root[key];
  if (!isPlainObject(value)) {
    throw new ScanManifestError('manifest-invalid-section', `package.json "${key}" must be an object`);
  }
  return value;
}

function ownKeys(obj: Record<string, unknown>): string[] {
  return Object.keys(obj);
}

function countIgnored(root: Record<string, unknown>, key: string): number {
  const value = root[key];
  return isPlainObject(value) ? ownKeys(value).length : 0;
}

/** Pure: parses root package.json text into sorted direct dependencies. */
export function parsePackageManifest(content: string): ParsedPackageManifest {
  if (typeof content !== 'string' || content.trim() === '') {
    throw new ScanManifestError('manifest-missing', 'package.json is missing or empty');
  }
  let root: unknown;
  try {
    root = JSON.parse(content.charCodeAt(0) === 0xfeff ? content.slice(1) : content);
  } catch {
    throw new ScanManifestError('manifest-invalid-json', 'package.json is not valid JSON');
  }
  if (!isPlainObject(root)) {
    throw new ScanManifestError('manifest-not-object', 'package.json must contain a JSON object');
  }
  const prod = section(root, 'dependencies');
  const dev = section(root, 'devDependencies');

  const entries = new Map<string, { value: unknown; kind: 'prod' | 'dev'; dupDev?: unknown }>();
  for (const name of ownKeys(prod)) entries.set(name, { value: prod[name], kind: 'prod' });
  for (const name of ownKeys(dev)) {
    const existing = entries.get(name);
    if (existing) existing.dupDev = dev[name];
    else entries.set(name, { value: dev[name], kind: 'dev' });
  }

  const dependencies: ManifestDependencyInput[] = [];
  const issues: ManifestDependencyIssue[] = [];
  for (const name of [...entries.keys()].sort(compareCodeUnits)) {
    const entry = entries.get(name) as { value: unknown; kind: 'prod' | 'dev'; dupDev?: unknown };
    const identity: PartialDependencyIdentity = { name, kind: entry.kind };
    if (typeof entry.value === 'string') identity.range = entry.value;
    if (!isScannableNpmName(name)) {
      issues.push({
        dependency: identity,
        code: 'invalid-package-name',
        message: 'Dependency name is not a valid npm package name',
      });
      continue;
    }
    if (typeof entry.value !== 'string') {
      issues.push({
        dependency: identity,
        code: 'invalid-dependency-value',
        message: 'Dependency value must be a string',
      });
      continue;
    }
    const warnings: ScanWarning[] = [];
    if (Object.prototype.hasOwnProperty.call(entry, 'dupDev')) {
      const devRange = typeof entry.dupDev === 'string' ? entry.dupDev : '(non-string)';
      warnings.push(
        createScanWarning(
          'duplicate-dependency',
          `${name} is declared in dependencies (${entry.value}) and devDependencies (${devRange}); using dependencies`,
          'manifest'
        )
      );
    }
    dependencies.push({ name, range: entry.value, kind: entry.kind, warnings });
  }

  const warnings: ScanWarning[] = [];
  const ignoredOptionalCount = countIgnored(root, 'optionalDependencies');
  const ignoredPeerCount = countIgnored(root, 'peerDependencies');
  if (ignoredOptionalCount > 0) {
    warnings.push(
      createScanWarning(
        'optional-dependencies-ignored',
        `Ignored ${ignoredOptionalCount} optionalDependencies`,
        'manifest'
      )
    );
  }
  if (ignoredPeerCount > 0) {
    warnings.push(
      createScanWarning(
        'peer-dependencies-ignored',
        `Ignored ${ignoredPeerCount} peerDependencies`,
        'manifest'
      )
    );
  }
  const ws = root['workspaces'];
  const hasWorkspaces = Array.isArray(ws) || isPlainObject(ws);
  return { dependencies, issues, warnings, hasWorkspaces, ignoredOptionalCount, ignoredPeerCount };
}
