// Main exports for @revenant/core
export * from './types.js';
export * from './cache.js';
export * from './sources/index.js';
export * from './lockfile/index.js';
export * from './classifier/index.js';
export * from './prescriber/index.js';
export * from './scanner/wire.js';
export { scanRepository } from './scanner/scan.js';
export type { ScanRepositoryOptions } from './scanner/scan.js';
export { scanLoadedRepository } from './scanner/engine.js';
export type { ScanOptions, ScannerDeps } from './scanner/engine.js';
export { parsePackageManifest } from './scanner/manifest.js';
export type { ParsedPackageManifest } from './scanner/manifest.js';
export { normalizeScanInput } from './scanner/input.js';
export type { NormalizedScanInput } from './scanner/input.js';
export { ScanInputError, ScanLoadingError, ScanManifestError } from './scanner/errors.js';
export { loadLocalRepository } from './scanner/local-loader.js';
export { fetchNpmLatest } from './sources/npm/fetcher.js';
export {
  createGuardedPersistentCache,
  createPackageSignalsCache,
  createGithubContentsCache,
  packageSignalsCodec,
  packageSignalsCacheKey,
  PERSISTENT_CACHE_OP_TIMEOUT_MS,
  PERSISTENT_CACHE_CONNECT_TIMEOUT_MS,
  PersistentCacheUnavailableError,
} from './scanner/persistent.js';
export { packageSignalsToWire, parsePackageSignalsWire } from './scanner/wire.js';
