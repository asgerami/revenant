// Helpers shared by the selector-aware lockfile resolvers.
import semver from 'semver';
import type { LockResolution } from './index.js';

export type DependencyKind = 'prod' | 'dev';

export function lockError(code: string, message: string): LockResolution {
  return { status: 'error', code, message };
}

export function mismatch(name: string, range: string, found: string): LockResolution {
  return lockError(
    'lockfile-range-mismatch',
    `Lockfile declares ${name}@${found}, but package.json declares ${name}@${range}.`
  );
}

/** Accepts a concrete locked version only if it is valid semver and satisfies the declared range. */
export function verifyLocked(name: string, range: string, version: string): LockResolution {
  const valid = semver.valid(version);
  if (valid === null) {
    return lockError('malformed-lockfile', `Lockfile version for ${name} is not valid semver.`);
  }
  if (semver.validRange(range) !== null && !semver.satisfies(valid, range, { includePrerelease: true })) {
    return lockError(
      'lockfile-range-mismatch',
      `Locked ${name}@${valid} does not satisfy declared range ${range}.`
    );
  }
  return { status: 'resolved', version: valid };
}
