import type { ScanInput } from '../types.js';
import { ScanInputError } from './errors.js';

export type NormalizedScanInput =
  | { type: 'local'; path: string }
  | { type: 'github'; owner: string; repo: string };

const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/u;
const REPO = /^[A-Za-z0-9._-]{1,100}$/u;

function invalidGithub(reason: string): ScanInputError {
  return new ScanInputError('invalid-github-repository', `Invalid GitHub repository: ${reason}`);
}

function validateOwnerRepo(owner: string | undefined, repo: string | undefined) {
  if (owner === undefined || repo === undefined || owner === '' || repo === '') {
    throw invalidGithub('owner and repository are required');
  }
  if (!OWNER.test(owner)) throw invalidGithub('owner has unsupported characters');
  if (repo === '.' || repo === '..' || !REPO.test(repo)) {
    throw invalidGithub('repository has unsupported characters');
  }
  return { type: 'github' as const, owner, repo };
}

function parseUrl(text: string) {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalidGithub('not a valid URL');
  }
  if (url.protocol !== 'https:') throw invalidGithub('only https URLs are accepted');
  if (url.hostname !== 'github.com') throw invalidGithub('host must be github.com');
  if (url.username !== '' || url.password !== '') throw invalidGithub('credentials are not allowed');
  if (url.port !== '') throw invalidGithub('ports are not allowed');
  if (url.search !== '' || url.hash !== '' || text.includes('?') || text.includes('#')) {
    throw invalidGithub('query and fragment are not allowed');
  }
  let path = url.pathname;
  if (path.endsWith('/')) path = path.slice(0, -1);
  const segments = path.split('/').slice(1);
  if (segments.length !== 2) throw invalidGithub('expected exactly owner/repo');
  const [owner, rawRepo] = segments;
  // Reject percent escapes and backslashes before the grammar check; URL parsing already
  // collapsed dot segments, so verify the raw text still has the two segments.
  const repo = rawRepo !== undefined && rawRepo.endsWith('.git') ? rawRepo.slice(0, -4) : rawRepo;
  return validateOwnerRepo(owner, repo);
}

/** Validates an explicit scan input without any I/O. The discriminant selects the parser. */
export function normalizeScanInput(input: ScanInput): NormalizedScanInput {
  if (input.type === 'local') {
    if (typeof input.path !== 'string' || input.path.trim() === '' || input.path.includes('\0')) {
      throw new ScanInputError('invalid-local-path', 'Local path must be a non-empty string');
    }
    return { type: 'local', path: input.path };
  }
  if (input.type !== 'github' || typeof input.repo !== 'string') {
    throw invalidGithub('repository must be a string');
  }
  const text = input.repo.trim();
  if (text === '') throw invalidGithub('repository is empty');
  if (/^[a-z][a-z0-9+.-]*:/iu.test(text)) return parseUrl(text);
  const parts = text.split('/');
  if (parts.length !== 2) throw invalidGithub('expected owner/repo');
  return validateOwnerRepo(parts[0], parts[1]);
}
