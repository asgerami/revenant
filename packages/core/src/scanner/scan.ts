// Public scanner entry point: input normalization, loading, cancellation wiring.
import { fetchPublicRepositoryFiles } from '../sources/github/contents-fetcher.js';
import type { LoadedRepository, ScanEvent, ScanInput, ScanSummary } from '../types.js';
import { scanLoadedRepository, resolveScannerDeps, type ScanOptions, type ScannerDeps } from './engine.js';
import { ScanInputError } from './errors.js';
import { normalizeScanInput } from './input.js';

export interface ScanRepositoryOptions extends ScanOptions {
  /** Test seam for the remote loader. */
  loadGitHubRepository?: (
    repository: { owner: string; repo: string },
    options: { token?: string; signal?: AbortSignal }
  ) => Promise<LoadedRepository>;
}

/**
 * Scans a repository. The returned generator's return() and throw() abort the internal
 * controller before delegating, so a pending loader/source call is interrupted.
 */
export function scanRepository(
  input: ScanInput,
  options: ScanRepositoryOptions = {}
): AsyncGenerator<ScanEvent, ScanSummary, undefined> {
  const ctl = new AbortController();
  const onCallerAbort = (): void => ctl.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) ctl.abort(options.signal.reason);
    else options.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  async function* run(): AsyncGenerator<ScanEvent, ScanSummary, undefined> {
    try {
      const normalized = normalizeScanInput(input);
      if (normalized.type === 'local') {
        throw new ScanInputError('local-not-supported-yet', 'Scanning a local path is not supported yet');
      }
      if (ctl.signal.aborted) throw ctl.signal.reason ?? new Error('Scan aborted');
      const loadOptions: { token?: string; signal?: AbortSignal } = { signal: ctl.signal };
      if (options.githubToken) loadOptions.token = options.githubToken;
      const repo = normalized;
      const loaded = await (options.loadGitHubRepository
        ? options.loadGitHubRepository(repo, loadOptions)
        : fetchPublicRepositoryFiles(repo, loadOptions));
      const deps: ScannerDeps = resolveScannerDeps(options.deps);
      return yield* scanLoadedRepository(loaded, { ...options, signal: ctl.signal }, deps);
    } finally {
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  const inner = run();
  const wrapper: AsyncGenerator<ScanEvent, ScanSummary, undefined> = {
    next: (...args) => inner.next(...args),
    return: (value) => {
      ctl.abort();
      return inner.return(value);
    },
    throw: (error) => {
      ctl.abort(error);
      return inner.throw(error);
    },
    [Symbol.asyncIterator]() {
      return wrapper;
    },
  } as AsyncGenerator<ScanEvent, ScanSummary, undefined>;
  return wrapper;
}
