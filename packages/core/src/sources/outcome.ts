// Typed source outcomes: authoritative data vs. not-found vs. unsupported vs. operational failure.
export type SourceOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'not-found'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string; retryable: boolean };

export function ok<T>(value: T): SourceOutcome<T> {
  return { status: 'ok', value };
}

export function sourceError<T = never>(message: string, retryable: boolean): SourceOutcome<T> {
  return { status: 'error', message, retryable };
}

/** Maps a thrown error to an operational error outcome. Aborts are not retryable. */
export function errorToOutcome<T = never>(error: unknown, signal?: AbortSignal): SourceOutcome<T> {
  if (signal?.aborted) return sourceError('aborted', false);
  const err = error instanceof Error ? error : new Error(String(error));
  const cause = (err as { lastError?: Error }).lastError;
  return sourceError(cause ? `${err.message}: ${cause.message}` : err.message, true);
}
