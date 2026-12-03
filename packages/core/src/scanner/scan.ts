// Public scanner entry point: input normalization, loading, cancellation wiring.
import { createGithubContentsCache, createGuardedPersistentCache } from './persistent.js';
import { fetchPublicRepositoryFiles } from '../sources/github/contents-fetcher.js';
import type { LayeredCache } from '../cache.js';
import type { LoadedRepository, ScanEvent, ScanInput, ScanSummary } from '../types.js';
import { scanLoadedRepository, resolveScannerDeps, type ScanOptions, type ScannerDeps } from './engine.js';
import { loadLocalRepository, type LoadLocalOptions } from './local-loader.js';
import { normalizeScanInput } from './input.js';

export interface ScanRepositoryOptions extends ScanOptions {
  /** Test seam for the remote loader. */
  loadGitHubRepository?: (
    repository: { owner: string; repo: string },
    options: { token?: string; signal?: AbortSignal; cache?: LayeredCache<string> }
  ) => Promise<LoadedRepository>;
  /** Test seam for the local loader. */
  loadLocalRepository?: (path: string, options: LoadLocalOptions) => Promise<LoadedRepository>;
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
      if (ctl.signal.aborted) throw ctl.signal.reason ?? new Error('Scan aborted');
      if (normalized.type === 'local') {
        const loaded = await (options.loadLocalRepository ?? loadLocalRepository)(normalized.path, {
          signal: ctl.signal,
        });
        const localDeps: ScannerDeps = resolveScannerDeps(options.deps);
        return yield* scanLoadedRepository(loaded, { ...options, signal: ctl.signal }, localDeps);
      }
      const loadOptions: { token?: string; signal?: AbortSignal; cache?: ReturnType<typeof createGithubContentsCache> } = {
        signal: ctl.signal,
      };
      if (options.persistentCache) {
        loadOptions.cache = createGithubContentsCache(createGuardedPersistentCache(
            options.persistentCache,
            options.persistentCacheTimeoutMs === undefined ? {} : { timeoutMs: options.persistentCacheTimeoutMs }
          )
        );
      }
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
