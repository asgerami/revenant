import type {
  PartialDependencyIdentity,
  ScanErrorEvent,
  ScanErrorStage,
  ScanEvent,
  ScanWarning,
  ScanWarningCode,
  ScanWarningSource,
} from '../types.js';

export const MAX_SCAN_MESSAGE_LENGTH = 500;

/** Finite sets kept exhaustive by the compiler and exercised by unit tests. */
export const SCAN_EVENT_TYPES = {
  result: 'result',
  error: 'error',
} as const satisfies Record<ScanEvent['type'], ScanEvent['type']>;

export const SCAN_ERROR_STAGES = {
  manifest: 'manifest',
  lockfile: 'lockfile',
  'version-resolution': 'version-resolution',
  npm: 'npm',
  downloads: 'downloads',
  github: 'github',
  osv: 'osv',
  prescription: 'prescription',
} as const satisfies Record<ScanErrorStage, ScanErrorStage>;

export type ScanInputErrorCode =
  | 'invalid-local-path'
  | 'local-path-not-found'
  | 'local-path-not-directory'
  | 'local-path-symlink'
  | 'invalid-github-repository';

export type ScanLoadingErrorCode =
  | 'file-outside-root'
  | 'file-symlink'
  | 'file-not-regular'
  | 'file-too-large'
  | 'file-unreadable'
  | 'private-repository-not-supported'
  | 'repository-not-found'
  | 'github-forbidden'
  | 'github-rate-limited'
  | 'github-unavailable'
  | 'github-malformed-response'
  | 'github-file-too-large'
  | 'github-unsafe-entry';

export type ScanManifestErrorCode =
  | 'manifest-missing'
  | 'manifest-unreadable'
  | 'manifest-invalid-json'
  | 'manifest-not-object'
  | 'manifest-invalid-section';

/** Known dependency error codes are correlated with their scanner stage internally. */
export interface DependencyErrorCodeByStage {
  manifest: 'invalid-package-name' | 'invalid-dependency-value';
  lockfile:
    | 'malformed-lockfile'
    | 'unsupported-lockfile'
    | 'unsupported-yarn-berry'
    | 'lockfile-range-mismatch';
  'version-resolution':
    | 'unsupported-dependency-spec'
    | 'invalid-version-range'
    | 'npm-package-not-found'
    | 'npm-unavailable'
    | 'no-published-version-satisfies-range';
  npm: 'npm-package-not-found' | 'npm-unavailable' | 'npm-malformed-response';
  downloads: 'downloads-unavailable';
  github: 'github-token-missing' | 'github-unsupported-host' | 'github-unavailable';
  osv: 'osv-unavailable';
  prescription: 'prescription-failed';
}

const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]+)@/giu;
const AUTHORIZATION_VALUE =
  /\b((?:proxy-)?authorization)(["']?\s*[:=]\s*["']?)(?:(?:bearer|basic|token)\s+)?[^,\s;}"']+/giu;
const STANDALONE_AUTHORIZATION = /\b(bearer|basic)\s+[^,\s;}"']+/giu;
const SECRET_FIELD =
  /\b(github[_-]?token|access[_-]?token|x-api-key|api[_-]?key|client[_-]?secret)(["']?\s*[:=]\s*["']?)[^,\s;}"']+/giu;
const SECRET_QUERY_PARAMETER =
  /([?&](?:access_token|token|api_key|key|client_secret)=)[^&#\s]*/giu;
// Matching control characters is the point: they are stripped from untrusted text.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/gu;

/**
 * Makes untrusted operational text safe for public scanner output.
 * Only the first line is retained so an Error stack cannot be copied into an event.
 */
export function sanitizeScanMessage(message: string): string {
  const firstLine = message.split(/[\r\n]/u, 1)[0] ?? '';
  const sanitized = firstLine
    .replace(URL_CREDENTIALS, '$1')
    .replace(AUTHORIZATION_VALUE, '$1$2[REDACTED]')
    .replace(STANDALONE_AUTHORIZATION, '$1 [REDACTED]')
    .replace(SECRET_FIELD, '$1$2[REDACTED]')
    .replace(SECRET_QUERY_PARAMETER, '$1[REDACTED]')
    .replace(CONTROL_CHARACTERS, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

  const bounded = Array.from(sanitized).slice(0, MAX_SCAN_MESSAGE_LENGTH).join('');
  return bounded.length > 0 ? bounded : 'Scanner operation failed';
}

class SafeScanError<Code extends string> extends Error {
  readonly code: Code;
  readonly retryable: boolean;

  constructor(name: string, code: Code, message: string, retryable: boolean) {
    super(sanitizeScanMessage(message));
    this.name = name;
    this.code = code;
    this.retryable = retryable;
  }
}

/** Invalid or unauthorized repository input detected before loading starts. */
export class ScanInputError extends SafeScanError<ScanInputErrorCode> {
  constructor(code: ScanInputErrorCode, message: string) {
    super('ScanInputError', code, message, false);
  }
}

/** Repository loading failed before a valid manifest could be parsed. */
export class ScanLoadingError extends SafeScanError<ScanLoadingErrorCode> {
  constructor(code: ScanLoadingErrorCode, message: string, retryable = false) {
    super('ScanLoadingError', code, message, retryable);
  }
}

/** The root package manifest is absent, unreadable, or structurally invalid. */
export class ScanManifestError extends SafeScanError<ScanManifestErrorCode> {
  constructor(code: ScanManifestErrorCode, message: string) {
    super('ScanManifestError', code, message, false);
  }
}

export function createScanWarning(
  code: ScanWarningCode,
  message: string,
  source?: ScanWarningSource
): ScanWarning {
  const warning: ScanWarning = {
    code,
    message: sanitizeScanMessage(message),
  };

  if (source !== undefined) {
    warning.source = source;
  }

  return warning;
}

export function createDependencyErrorEvent<Stage extends ScanErrorStage>(
  dependency: PartialDependencyIdentity,
  stage: Stage,
  code: DependencyErrorCodeByStage[Stage],
  message: string,
  retryable: boolean
): ScanErrorEvent {
  return {
    type: 'error',
    dependency: { ...dependency },
    stage,
    code,
    message: sanitizeScanMessage(message),
    retryable,
  };
}
