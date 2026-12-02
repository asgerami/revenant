// Dependency-spec classification and published-version fallback.
import semver from 'semver';

export type DependencySpecClass =
  | { kind: 'semver' }
  | { kind: 'unsupported'; code: 'unsupported-dependency-spec'; reason: string }
  | { kind: 'invalid'; code: 'invalid-version-range' };

const PROTOCOL = /^[a-z][a-z0-9+.-]*:/i;
const PATH_LIKE = /^(?:\.{1,2}\/|~\/|\/)/;
const GITHUB_SHORTHAND = /^[\w.-]+\/[\w.-]+(?:#.*)?$/;
const TAG = /^[A-Za-z][A-Za-z0-9._-]*$/;

function unsupported(reason: string): DependencySpecClass {
  return { kind: 'unsupported', code: 'unsupported-dependency-spec', reason };
}

export function classifyDependencySpec(range: string): DependencySpecClass {
  const spec = range.trim();
  if (PROTOCOL.test(spec)) {
    const protocol = spec.slice(0, spec.indexOf(':')).toLowerCase();
    return unsupported(`protocol ${protocol}:`);
  }
  if (PATH_LIKE.test(spec)) return unsupported('local path');
  if (semver.validRange(spec) !== null) return { kind: 'semver' };
  if (GITHUB_SHORTHAND.test(spec)) return unsupported('github shorthand');
  if (TAG.test(spec)) return unsupported('dist-tag');
  return { kind: 'invalid', code: 'invalid-version-range' };
}

export type PublishedResolution =
  | { status: 'resolved'; version: string }
  | {
      status: 'error';
      code: 'unsupported-dependency-spec' | 'invalid-version-range' | 'no-published-version-satisfies-range';
      message: string;
    };

/** Picks the lowest actually published version that satisfies the range. */
export function resolvePublishedVersion(
  range: string,
  publishedVersions: Iterable<string>
): PublishedResolution {
  const spec = classifyDependencySpec(range);
  if (spec.kind === 'unsupported') {
    return {
      status: 'error',
      code: spec.code,
      message: `Unsupported dependency spec "${range}" (${spec.reason}).`,
    };
  }
  if (spec.kind === 'invalid') {
    return { status: 'error', code: spec.code, message: `Invalid version range "${range}".` };
  }
  const matches: string[] = [];
  for (const key of publishedVersions) {
    const valid = semver.valid(key);
    if (valid !== null && valid === key && semver.satisfies(valid, range.trim())) matches.push(valid);
  }
  matches.sort(semver.compare);
  const lowest = matches[0];
  if (lowest === undefined) {
    return {
      status: 'error',
      code: 'no-published-version-satisfies-range',
      message: `No published version satisfies "${range}".`,
    };
  }
  return { status: 'resolved', version: lowest };
}
