// Pure validation/decoding of GitHub REST Contents API payloads.
import type { RecognizedRepositoryFile } from '../../types.js';
import { ScanLoadingError } from '../../scanner/errors.js';

export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const MAX_LOCKFILE_BYTES = 10 * 1024 * 1024;
export const MAX_JSON_MEDIA_BYTES = 1024 * 1024;

export const RECOGNIZED_FILES: readonly RecognizedRepositoryFile[] = [
  'package.json',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'pnpm-workspace.yaml',
];

export interface RootFileEntry {
  name: RecognizedRepositoryFile;
  sha: string;
  size: number;
}

function malformed(message: string): ScanLoadingError {
  return new ScanLoadingError('github-malformed-response', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function fileLimit(name: RecognizedRepositoryFile): number {
  return name === 'package.json' || name === 'pnpm-workspace.yaml'
    ? MAX_MANIFEST_BYTES
    : MAX_LOCKFILE_BYTES;
}

export function isRecognizedFile(name: string): name is RecognizedRepositoryFile {
  return (RECOGNIZED_FILES as readonly string[]).includes(name);
}

/** Returns whether the repository metadata states `private: false`. */
export function parseRepositoryVisibility(payload: unknown): { isPrivate: boolean } {
  if (!isRecord(payload) || typeof payload['private'] !== 'boolean') {
    throw malformed('Repository metadata is missing the private flag');
  }
  return { isPrivate: payload['private'] };
}

function assertSize(name: RecognizedRepositoryFile, size: number): void {
  if (size > fileLimit(name)) {
    throw new ScanLoadingError('github-file-too-large', `${name} exceeds the size limit`);
  }
}

/** Validates the root listing and returns only recognized entries, in recognized-file order. */
export function parseRootListing(payload: unknown): RootFileEntry[] {
  if (!Array.isArray(payload)) throw malformed('Root listing is not an array');
  const found = new Map<RecognizedRepositoryFile, RootFileEntry>();
  for (const entry of payload) {
    if (!isRecord(entry) || typeof entry['name'] !== 'string' || typeof entry['type'] !== 'string') {
      throw malformed('Root listing entry is malformed');
    }
    const name = entry['name'];
    if (!isRecognizedFile(name)) continue;
    if (entry['type'] !== 'file') {
      throw new ScanLoadingError(
        'github-unsafe-entry',
        `${name} is a ${entry['type']}, not a regular file`
      );
    }
    const size = entry['size'];
    const sha = entry['sha'];
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || typeof sha !== 'string' || sha === '') {
      throw malformed(`${name} listing entry has an invalid size or sha`);
    }
    if (found.has(name)) throw malformed(`${name} appears twice in the listing`);
    assertSize(name, size);
    found.set(name, { name, sha, size });
  }
  return RECOGNIZED_FILES.flatMap((name) => {
    const entry = found.get(name);
    return entry ? [entry] : [];
  });
}

export function decodeUtf8(bytes: Uint8Array, name: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw malformed(`${name} is not valid UTF-8`);
  }
}

/** Decodes a JSON-media file response (Base64) against its listing entry. */
export function parseJsonFileContent(payload: unknown, entry: RootFileEntry): string {
  if (!isRecord(payload)) throw malformed(`${entry.name} response is not an object`);
  const type = payload['type'];
  if (type !== 'file') {
    throw new ScanLoadingError('github-unsafe-entry', `${entry.name} response is not a regular file`);
  }
  if (payload['encoding'] !== 'base64' || typeof payload['content'] !== 'string') {
    throw malformed(`${entry.name} response is not Base64 encoded`);
  }
  if (payload['size'] !== entry.size) throw malformed(`${entry.name} size does not match its listing`);
  const compact = payload['content'].replace(/\r?\n/gu, '');
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(compact)) {
    throw malformed(`${entry.name} Base64 is not canonical`);
  }
  const bytes = Buffer.from(compact, 'base64');
  if (bytes.length !== entry.size) throw malformed(`${entry.name} decoded length disagrees with its size`);
  return decodeUtf8(bytes, entry.name);
}

/** True when the file must be fetched with raw media (lockfile above the JSON media limit). */
export function needsRawMedia(entry: RootFileEntry): boolean {
  return entry.size > MAX_JSON_MEDIA_BYTES && entry.name !== 'package.json' && entry.name !== 'pnpm-workspace.yaml';
}

/** Validates a raw-media body against its listing entry and decodes it. */
export function parseRawFileContent(bytes: Uint8Array, entry: RootFileEntry): string {
  if (bytes.length > fileLimit(entry.name)) {
    throw new ScanLoadingError('github-file-too-large', `${entry.name} exceeds the size limit`);
  }
  if (bytes.length !== entry.size) throw malformed(`${entry.name} raw length disagrees with its listing`);
  return decodeUtf8(bytes, entry.name);
}
