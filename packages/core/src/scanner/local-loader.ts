// Safe local repository loader: reads only the five recognized root files.
import { lstat, readFile, realpath } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { LoadedRepository, RecognizedRepositoryFile } from '../types.js';
import { ScanInputError, ScanLoadingError, ScanManifestError } from './errors.js';

const MIB = 1024 * 1024;

export interface LocalLoaderFs {
  lstat(path: string): Promise<Pick<Stats, 'isDirectory' | 'isFile' | 'isSymbolicLink' | 'size'>>;
  realpath(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
}

export interface LocalLoaderLimits {
  /** Limit for package.json and pnpm-workspace.yaml. */
  manifestBytes: number;
  /** Limit for each lockfile. */
  lockfileBytes: number;
}

export const DEFAULT_LOCAL_LIMITS: LocalLoaderLimits = {
  manifestBytes: MIB,
  lockfileBytes: 10 * MIB,
};

export interface LoadLocalOptions {
  signal?: AbortSignal;
  fsImpl?: LocalLoaderFs;
  limits?: Partial<LocalLoaderLimits>;
}

const defaultFs: LocalLoaderFs = {
  lstat: (p) => lstat(p),
  realpath: (p) => realpath(p),
  readFile: (p) => readFile(p),
};

const FILES: ReadonlyArray<{ name: RecognizedRepositoryFile; lock: boolean }> = [
  { name: 'package.json', lock: false },
  { name: 'pnpm-lock.yaml', lock: true },
  { name: 'package-lock.json', lock: true },
  { name: 'yarn.lock', lock: true },
  { name: 'pnpm-workspace.yaml', lock: false },
];

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new Error('Scan aborted');
}

function isNotFound(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** Loads the recognized root files of a local checkout without executing or recursing. */
export async function loadLocalRepository(
  path: string,
  options: LoadLocalOptions = {}
): Promise<LoadedRepository> {
  const fs = options.fsImpl ?? defaultFs;
  const limits = { ...DEFAULT_LOCAL_LIMITS, ...options.limits };
  const { signal } = options;
  if (typeof path !== 'string' || path.trim() === '' || path.includes('\0')) {
    throw new ScanInputError('invalid-local-path', 'Local path must be a non-empty string');
  }
  throwIfAborted(signal);
  const root = resolve(path);
  let rootStat;
  try {
    rootStat = await fs.lstat(root);
  } catch (error) {
    if (isNotFound(error)) throw new ScanInputError('local-path-not-found', 'Local path does not exist');
    throw new ScanInputError('local-path-not-found', 'Local path cannot be read');
  }
  if (rootStat.isSymbolicLink()) throw new ScanInputError('local-path-symlink', 'Local path is a symbolic link');
  if (!rootStat.isDirectory()) throw new ScanInputError('local-path-not-directory', 'Local path is not a directory');

  let realRoot: string;
  try {
    realRoot = await fs.realpath(root);
  } catch {
    throw new ScanInputError('local-path-not-found', 'Local path cannot be read');
  }

  const files = new Map<RecognizedRepositoryFile, string>();
  for (const { name, lock } of FILES) {
    throwIfAborted(signal);
    const file = join(root, name);
    const isManifest = name === 'package.json';
    let stat;
    try {
      stat = await fs.lstat(file);
    } catch (error) {
      if (isNotFound(error)) {
        if (isManifest) throw new ScanManifestError('manifest-missing', 'package.json was not found');
        continue;
      }
      if (isManifest) throw new ScanManifestError('manifest-unreadable', 'package.json cannot be read');
      throw new ScanLoadingError('file-unreadable', `${name} cannot be read`);
    }
    if (stat.isSymbolicLink()) throw new ScanLoadingError('file-symlink', `${name} is a symbolic link`);
    if (!stat.isFile()) throw new ScanLoadingError('file-not-regular', `${name} is not a regular file`);
    const limit = lock ? limits.lockfileBytes : limits.manifestBytes;
    if (stat.size > limit) throw new ScanLoadingError('file-too-large', `${name} exceeds the size limit`);

    let bytes: Uint8Array;
    try {
      const real = await fs.realpath(file);
      if (real !== join(realRoot, name) && !(isAbsolute(real) && real.startsWith(realRoot + sep))) {
        throw new ScanLoadingError('file-outside-root', `${name} resolves outside the root`);
      }
      throwIfAborted(signal);
      bytes = await fs.readFile(file);
    } catch (error) {
      if (error instanceof ScanLoadingError) throw error;
      if (signal?.aborted) throw signal.reason ?? error;
      if (isManifest) throw new ScanManifestError('manifest-unreadable', 'package.json cannot be read');
      throw new ScanLoadingError('file-unreadable', `${name} cannot be read`);
    }
    if (bytes.byteLength > limit) throw new ScanLoadingError('file-too-large', `${name} exceeds the size limit`);
    try {
      files.set(name, new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      if (isManifest) throw new ScanManifestError('manifest-unreadable', 'package.json is not valid UTF-8');
      throw new ScanLoadingError('file-unreadable', `${name} is not valid UTF-8`);
    }
  }
  return { identity: { type: 'local', root: realRoot }, files, warnings: [] };
}
