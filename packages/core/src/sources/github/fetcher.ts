// GitHub GraphQL API fetcher with batching, caching, and retry

import { MemoryCache } from '../../cache.js';
import { fetchWithRetry, type RetryOptions } from '../../utils/retry.js';
import { errorToOutcome, ok, sourceError, type SourceOutcome } from '../outcome.js';

export interface GitHubRepoData {
  owner: string;
  name: string;
  isArchived: boolean;
  isDisabled: boolean;
  pushedAt: string | null;
  latestRelease: {
    tagName: string;
    publishedAt: string;
  } | null;
}

export interface GitHubBatchResponse {
  data: {
    [key: string]: {
      isArchived: boolean;
      isDisabled: boolean;
      pushedAt: string | null;
      latestRelease: {
        tagName: string;
        publishedAt: string;
      } | null;
    } | null;
  };
  errors?: Array<{ message: string }>;
}

const repoCache = new MemoryCache<GitHubRepoData>();

export function parseGitHubUrl(url: string): { owner: string; name: string } | null {
  try {
    const urlObj = new URL(url);
    if (urlObj.hostname !== 'github.com') return null;

    const parts = urlObj.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;

    const owner = parts[0];
    // Defensive: a repository URL may still carry `.git` (e.g. `repo.git#main`).
    const name = parts[1]?.replace(/\.git$/, '');

    if (!owner || !name) return null;

    return { owner, name };
  } catch {
    return null;
  }
}

export async function fetchGitHubRepos(
  repoUrls: string[],
  token: string | undefined
): Promise<Map<string, GitHubRepoData | null>> {
  if (!token) {
    console.warn('GITHUB_TOKEN not set, GitHub data will be unavailable');
    return new Map(repoUrls.map((url) => [url, null]));
  }

  const results = new Map<string, GitHubRepoData | null>();

  // Parse URLs and check cache
  const uncached: Array<{ url: string; owner: string; name: string }> = [];

  for (const url of repoUrls) {
    const parsed = parseGitHubUrl(url);
    if (!parsed) {
      results.set(url, null);
      continue;
    }

    const cacheKey = `github:${parsed.owner}/${parsed.name}`;
    const cached = repoCache.get(cacheKey);
    if (cached) {
      results.set(url, cached);
    } else {
      uncached.push({ url, ...parsed });
    }
  }

  if (uncached.length === 0) {
    return results;
  }

  // Batch fetch in groups of 50
  const batchSize = 50;
  for (let i = 0; i < uncached.length; i += batchSize) {
    const batch = uncached.slice(i, i + batchSize);
    const batchResults = await fetchBatch(batch, token);

    for (const item of batch) {
      const data = batchResults.get(`${item.owner}/${item.name}`);
      results.set(item.url, data || null);

      if (data) {
        const cacheKey = `github:${item.owner}/${item.name}`;
        repoCache.set(cacheKey, data);
      }
    }
  }

  return results;
}

async function fetchBatch(
  repos: Array<{ owner: string; name: string }>,
  token: string
): Promise<Map<string, GitHubRepoData | null>> {
  const results = new Map<string, GitHubRepoData | null>();

  // Build GraphQL query with aliases
  const queries = repos
    .map((repo, idx) => {
      const alias = `repo${idx}`;
      return `
        ${alias}: repository(owner: "${repo.owner}", name: "${repo.name}") {
          isArchived
          isDisabled
          pushedAt
          latestRelease {
            tagName
            publishedAt
          }
        }
      `;
    })
    .join('\n');

  const query = `
    query {
      ${queries}
    }
  `;

  try {
    const response = await fetchWithRetry(async (signal) => {
      const res = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query }),
      });

      if (!res.ok) {
        throw new Error(`GitHub API returned ${res.status}`);
      }

      return (await res.json()) as GitHubBatchResponse;
    });

    if (response.errors) {
      console.warn('GitHub GraphQL errors:', response.errors);
    }

    // Parse results
    repos.forEach((repo, idx) => {
      const alias = `repo${idx}`;
      const data = response.data[alias];

      if (data) {
        results.set(`${repo.owner}/${repo.name}`, {
          owner: repo.owner,
          name: repo.name,
          isArchived: data.isArchived,
          isDisabled: data.isDisabled,
          pushedAt: data.pushedAt,
          latestRelease: data.latestRelease,
        });
      } else {
        results.set(`${repo.owner}/${repo.name}`, null);
      }
    });
  } catch (error) {
    console.warn('GitHub batch fetch failed:', error);
    // Return null for all repos in this batch
    repos.forEach((repo) => {
      results.set(`${repo.owner}/${repo.name}`, null);
    });
  }

  return results;
}

export const GITHUB_TOKEN_MISSING_MESSAGE = 'GITHUB_TOKEN is not set';
const GITHUB_BATCH_SIZE = 50;

interface GraphQLError {
  message?: string;
  type?: string;
  path?: unknown[];
}

function isNotFoundFor(errors: GraphQLError[], alias: string): boolean {
  return errors.some((e) => e.type === 'NOT_FOUND' && Array.isArray(e.path) && e.path[0] === alias);
}

/** One GraphQL request for at most 50 repos, using variables for owner/name. */
async function fetchBatchDetailed(
  repos: Array<{ owner: string; name: string }>,
  token: string,
  signal: AbortSignal | undefined,
  retry: RetryOptions
): Promise<Array<SourceOutcome<GitHubRepoData>>> {
  const decls = repos.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(', ');
  const fields = repos
    .map(
      (_, i) =>
        `repo${i}: repository(owner: $o${i}, name: $n${i}) { isArchived isDisabled pushedAt latestRelease { tagName publishedAt } }`
    )
    .join('\n');
  const query = `query(${decls}) {\n${fields}\n}`;
  const variables: Record<string, string> = {};
  repos.forEach((r, i) => {
    variables[`o${i}`] = r.owner;
    variables[`n${i}`] = r.name;
  });
  const failAll = (message: string, retryable: boolean) =>
    repos.map(() => sourceError<GitHubRepoData>(message, retryable));
  let response: GitHubBatchResponse;
  try {
    response = await fetchWithRetry(async (attemptSignal) => {
      const res = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        signal: attemptSignal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      if (!res.ok) throw new Error(`GitHub API returned ${res.status}`);
      return (await res.json()) as GitHubBatchResponse;
    }, { ...retry, signal });
  } catch (error) {
    const o = errorToOutcome<GitHubRepoData>(error, signal);
    return repos.map(() => o);
  }
  const data = response?.data;
  if (typeof data !== 'object' || data === null) {
    return failAll('GitHub GraphQL response has no data', true);
  }
  const errors = (Array.isArray(response.errors) ? response.errors : []) as GraphQLError[];
  return repos.map((repo, idx) => {
    const alias = `repo${idx}`;
    const node = data[alias];
    if (node) {
      return ok<GitHubRepoData>({
        owner: repo.owner,
        name: repo.name,
        isArchived: node.isArchived,
        isDisabled: node.isDisabled,
        pushedAt: node.pushedAt,
        latestRelease: node.latestRelease,
      });
    }
    if (node === null && isNotFoundFor(errors, alias)) {
      return { status: 'not-found', message: `GitHub repository ${repo.owner}/${repo.name} not found` };
    }
    const own = errors.find((e) => Array.isArray(e.path) && e.path[0] === alias);
    return sourceError<GitHubRepoData>(
      own?.message ?? errors[0]?.message ?? `GitHub returned no data for ${repo.owner}/${repo.name}`,
      true
    );
  });
}

/**
 * One outcome per original URL. Unsupported hosts -> unsupported; no token -> error
 * with no request; only a NOT_FOUND GraphQL error for the repository -> not-found.
 */
export async function fetchGitHubReposDetailed(
  repoUrls: string[],
  token: string | undefined,
  signal?: AbortSignal,
  retry: RetryOptions = {}
): Promise<Map<string, SourceOutcome<GitHubRepoData>>> {
  const results = new Map<string, SourceOutcome<GitHubRepoData>>();
  const pending = new Map<string, { owner: string; name: string; urls: string[] }>();
  for (const url of repoUrls) {
    const parsed = parseGitHubUrl(url);
    if (!parsed) {
      results.set(url, { status: 'unsupported', message: `Unsupported repository URL: ${url}` });
      continue;
    }
    if (!token) {
      results.set(url, sourceError(GITHUB_TOKEN_MISSING_MESSAGE, false));
      continue;
    }
    const key = `${parsed.owner}/${parsed.name}`;
    const cached = repoCache.get(`github:${key}`);
    if (cached) {
      results.set(url, ok(cached));
      continue;
    }
    const entry = pending.get(key);
    if (entry) entry.urls.push(url);
    else pending.set(key, { ...parsed, urls: [url] });
  }
  const list = [...pending.values()];
  for (let i = 0; i < list.length; i += GITHUB_BATCH_SIZE) {
    const batch = list.slice(i, i + GITHUB_BATCH_SIZE);
    const outcomes = await fetchBatchDetailed(batch, token as string, signal, retry);
    batch.forEach((item, idx) => {
      const outcome = outcomes[idx] as SourceOutcome<GitHubRepoData>;
      if (outcome.status === 'ok') repoCache.set(`github:${item.owner}/${item.name}`, outcome.value);
      for (const url of item.urls) results.set(url, outcome);
    });
  }
  return results;
}

export function clearGitHubCache(): void {
  repoCache.clear();
}
