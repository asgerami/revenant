import type { FatalInfo } from './scan-reducer';

export const INVALID_SUMMARY_FATAL: FatalInfo = {
  code: 'invalid-summary',
  message: 'The scanner sent an unreadable summary.',
};

const UNKNOWN_FATAL: FatalInfo = {
  code: 'unknown',
  message: 'The scan failed.',
};

/** Decode a terminal fatal frame without letting malformed payloads create extra events. */
export function decodeFatalFrame(raw: string | null): FatalInfo {
  if (raw === null) return UNKNOWN_FATAL;

  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== 'object' || value === null) return UNKNOWN_FATAL;
    const fatal = value as { code?: unknown; message?: unknown };
    if (typeof fatal.code !== 'string' || typeof fatal.message !== 'string') return UNKNOWN_FATAL;
    return { code: fatal.code, message: fatal.message };
  } catch {
    return UNKNOWN_FATAL;
  }
}
