// Lockfile selection and compatibility readers.

import type { Dependency } from '../types.js';
import { createPnpmResolver, parsePnpmLockfile } from './pnpm.js';
import { createNpmResolver, parseNpmLockfile } from './npm.js';
import {
  createYarnBerryResolver,
  createYarnClassicResolver,
  parseYarnLockfile,
} from './yarn.js';

export type LockfileType = 'pnpm' | 'npm' | 'yarn' | 'none';

export type SelectedLockfile =
  | { type: 'pnpm'; name: 'pnpm-lock.yaml'; content: string }
  | { type: 'npm'; name: 'package-lock.json'; content: string }
  | { type: 'yarn-classic'; name: 'yarn.lock'; content: string }
  | { type: 'yarn-berry'; name: 'yarn.lock'; content: string }
  | { type: 'none' };

export type LockResolution =
  | { status: 'resolved'; version: string }
  | { status: 'absent' }
  | { status: 'error'; code: string; message: string };

export interface DirectLockfileResolver {
  resolve(dependency: Pick<Dependency, 'name' | 'range' | 'kind'>): LockResolution;
}

type LockfileName = Exclude<SelectedLockfile, { type: 'none' }>['name'];

interface LockfileSelectionWarning {
  code: 'multiple-lockfiles';
  message: string;
  source: 'lockfile';
  selected: LockfileName;
  ignored: readonly LockfileName[];
}

export interface LockfileSelection {
  selected: SelectedLockfile;
  warnings: readonly LockfileSelectionWarning[];
}

const LOCKFILE_PRECEDENCE = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
] as const satisfies readonly LockfileName[];

const YARN_BERRY_METADATA_MARKER = /^(?:\uFEFF)?__metadata:[\t ]*(?:#.*)?\r?$/m;

interface LockfileInput {
  name: string;
  content: string;
}

/**
 * Selects one recognized lockfile by file-name precedence, independent of input order.
 *
 * Duplicate inputs with the same recognized name are resolved by choosing the
 * lexicographically smallest content. They do not count as multiple lockfile formats.
 */
export function selectLockfile(files: readonly LockfileInput[]): LockfileSelection {
  const contentByName = new Map<LockfileName, string>();

  for (const file of files) {
    if (!isLockfileName(file.name)) continue;

    const previousContent = contentByName.get(file.name);
    if (previousContent === undefined || file.content < previousContent) {
      contentByName.set(file.name, file.content);
    }
  }

  const presentNames = LOCKFILE_PRECEDENCE.filter((name) => contentByName.has(name));
  const selectedName = presentNames[0];

  if (selectedName === undefined) {
    return { selected: { type: 'none' }, warnings: [] };
  }

  const content = contentByName.get(selectedName);
  if (content === undefined) {
    throw new Error(`Selected lockfile ${selectedName} has no content`);
  }

  const selected = toSelectedLockfile(selectedName, content);
  const ignored = presentNames.slice(1);
  const warnings: LockfileSelectionWarning[] =
    ignored.length === 0
      ? []
      : [
          {
            code: 'multiple-lockfiles',
            message: `Multiple lockfiles found. Selected ${selectedName}; ignored ${ignored.join(', ')}.`,
            source: 'lockfile',
            selected: selectedName,
            ignored,
          },
        ];

  return { selected, warnings };
}

function isLockfileName(name: string): name is LockfileName {
  return LOCKFILE_PRECEDENCE.some((candidate) => candidate === name);
}

function toSelectedLockfile(name: LockfileName, content: string): SelectedLockfile {
  switch (name) {
    case 'pnpm-lock.yaml':
      return { type: 'pnpm', name, content };
    case 'package-lock.json':
      return { type: 'npm', name, content };
    case 'yarn.lock':
      return {
        type: YARN_BERRY_METADATA_MARKER.test(content) ? 'yarn-berry' : 'yarn-classic',
        name,
        content,
      };
  }
}

/**
 * Detects the selected legacy parser type using deterministic file-name precedence.
 *
 * @deprecated Scanner code must use selectLockfile and a DirectLockfileResolver so
 * dependency name, declared range, and kind remain available during resolution.
 */
export function detectLockfileType(files: readonly LockfileInput[]): LockfileType {
  const selected = selectLockfile(files).selected;

  switch (selected.type) {
    case 'pnpm':
      return 'pnpm';
    case 'npm':
      return 'npm';
    case 'yarn-classic':
    case 'yarn-berry':
      return 'yarn';
    case 'none':
      return 'none';
  }
}

/**
 * Parses a lockfile into a name-only version map for legacy callers.
 *
 * @deprecated This API discards selectors and dependency kinds and can select a
 * duplicate installation. Scanner code must use DirectLockfileResolver instead.
 */
export function parseLockfile(content: string, type: LockfileType): Map<string, string> {
  switch (type) {
    case 'pnpm':
      return parsePnpmLockfile(content);
    case 'npm':
      return parseNpmLockfile(content);
    case 'yarn':
      return parseYarnLockfile(content);
    case 'none':
      return new Map();
  }
}

/**
 * Resolves from a name-only map for legacy callers.
 *
 * @deprecated This API cannot verify the direct selector or dependency kind and
 * can return a range rather than a concrete version. Scanner code must use
 * DirectLockfileResolver instead.
 */
export function resolveVersion(
  packageName: string,
  range: string,
  lockfileVersions: Map<string, string>
): string {
  const locked = lockfileVersions.get(packageName);
  if (locked) return locked;

  if (/^[0-9]/.test(range) && !range.includes('^') && !range.includes('~')) {
    return range;
  }

  return range;
}

/** Builds the selector-aware resolver for a selected lockfile. */
export function createLockfileResolver(selected: SelectedLockfile): DirectLockfileResolver {
  switch (selected.type) {
    case 'pnpm':
      return createPnpmResolver(selected.content);
    case 'npm':
      return createNpmResolver(selected.content);
    case 'yarn-classic':
      return createYarnClassicResolver(selected.content);
    case 'yarn-berry':
      return createYarnBerryResolver();
    case 'none':
      return { resolve: () => ({ status: 'absent' }) };
  }
}
