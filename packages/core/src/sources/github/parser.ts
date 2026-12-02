// GitHub parser - transforms GraphQL responses into PackageSignals fields

import { GITHUB_TOKEN_MISSING_MESSAGE, type GitHubRepoData } from './fetcher.js';
import type { SourceOutcome } from '../outcome.js';

export type RepoStatus = 'ok' | 'archived' | 'disabled' | 'missing' | 'unknown';

export interface GitHubSignals {
  repoStatus: RepoStatus;
  lastCommitAt: Date | null;
}

export type GitHubWarningCode =
  | 'github-token-missing'
  | 'github-unsupported-host'
  | 'github-unavailable';

export interface GitHubSignalsWithCompleteness extends GitHubSignals {
  warning?: GitHubWarningCode;
  complete: boolean;
}

/**
 * Maps a source outcome to signals. Only an authoritative not-found is `missing`;
 * every operational failure is `unknown` with a warning and complete: false.
 */
export function parseGitHubOutcome(
  outcome: SourceOutcome<GitHubRepoData>
): GitHubSignalsWithCompleteness {
  switch (outcome.status) {
    case 'ok':
      return { ...parseGitHubRepo(outcome.value), complete: true };
    case 'not-found':
      return { repoStatus: 'missing', lastCommitAt: null, complete: true };
    case 'unsupported':
      return {
        repoStatus: 'unknown',
        lastCommitAt: null,
        warning: 'github-unsupported-host',
        complete: false,
      };
    case 'error':
      return {
        repoStatus: 'unknown',
        lastCommitAt: null,
        warning:
          outcome.message === GITHUB_TOKEN_MISSING_MESSAGE
            ? 'github-token-missing'
            : 'github-unavailable',
        complete: false,
      };
  }
}

/**
 * Null means "no data", never "repository missing": use parseGitHubOutcome to
 * distinguish. Null maps to `unknown`.
 */
export function parseGitHubRepo(data: GitHubRepoData | null): GitHubSignals {
  if (!data) {
    return {
      repoStatus: 'unknown',
      lastCommitAt: null,
    };
  }

  let repoStatus: RepoStatus;
  if (data.isArchived) {
    repoStatus = 'archived';
  } else if (data.isDisabled) {
    repoStatus = 'disabled';
  } else {
    repoStatus = 'ok';
  }

  const lastCommitAt = data.pushedAt ? new Date(data.pushedAt) : null;

  return {
    repoStatus,
    lastCommitAt,
  };
}
