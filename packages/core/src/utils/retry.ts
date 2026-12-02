export interface RetryOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffMultiplier?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Return false to stop retrying and rethrow the original error. Default: always retry. */
  shouldRetry?: (error: Error) => boolean;
}

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export class RetryError extends Error {
  constructor(message: string, public lastError: Error) {
    super(message);
    this.name = 'RetryError';
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

async function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw abortReason(signal);
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  try {
    await new Promise<void>((resolve, reject) => {
      timeout = setTimeout(resolve, ms);

      if (signal) {
        onAbort = () => reject(abortReason(signal));
        signal.addEventListener('abort', onAbort, { once: true });

        // Defend against an abort between the initial check and listener setup.
        if (signal.aborted) {
          onAbort();
        }
      }
    });
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

async function runAttempt<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  callerSignal?: AbortSignal
): Promise<T> {
  if (callerSignal?.aborted) {
    throw abortReason(callerSignal);
  }

  const controller = new AbortController();
  const timeoutError = new TimeoutError('Request timeout');
  let timedOut = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onCallerAbort: (() => void) | undefined;
  let onAttemptAbort: (() => void) | undefined;

  try {
    if (callerSignal) {
      onCallerAbort = () => controller.abort(abortReason(callerSignal));
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });

      // Defend against an abort between the initial check and listener setup.
      if (callerSignal.aborted) {
        onCallerAbort();
      }
    }

    const aborted = new Promise<never>((_, reject) => {
      onAttemptAbort = () => reject(abortReason(controller.signal));
      controller.signal.addEventListener('abort', onAttemptAbort, { once: true });

      if (controller.signal.aborted) {
        onAttemptAbort();
      }
    });

    timeout = setTimeout(() => {
      timedOut = true;
      controller.abort(timeoutError);
    }, timeoutMs);

    if (callerSignal?.aborted) {
      throw abortReason(callerSignal);
    }

    const operation = Promise.resolve().then(() => fn(controller.signal));

    // Keep a rejection observer attached if cancellation wins and the operation
    // ignores its signal before rejecting later.
    void operation.catch(() => undefined);

    return await Promise.race([operation, aborted]);
  } catch (error) {
    if (callerSignal?.aborted) {
      throw abortReason(callerSignal);
    }
    if (timedOut) {
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
    if (callerSignal && onCallerAbort) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
    if (onAttemptAbort) {
      controller.signal.removeEventListener('abort', onAttemptAbort);
    }
  }
}

export async function fetchWithRetry<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const {
    maxAttempts = 3,
    initialDelayMs = 1000,
    maxDelayMs = 10000,
    backoffMultiplier = 2,
    timeoutMs = 10000,
    signal,
    shouldRetry,
  } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw abortReason(signal);
    }

    try {
      return await runAttempt(fn, timeoutMs, signal);
    } catch (error) {
      if (signal?.aborted) {
        throw abortReason(signal);
      }

      lastError = error instanceof Error ? error : new Error(String(error));

      // Non-retryable errors are rethrown as-is, not wrapped in RetryError.
      if (shouldRetry && !shouldRetry(lastError)) {
        throw lastError;
      }

      if (attempt === maxAttempts - 1) {
        break;
      }

      const delayMs = Math.min(
        initialDelayMs * Math.pow(backoffMultiplier, attempt),
        maxDelayMs
      );

      await abortableDelay(delayMs, signal);
    }
  }

  throw new RetryError(
    `Failed after ${maxAttempts} attempts`,
    lastError || new Error('Unknown error')
  );
}
