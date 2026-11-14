#!/usr/bin/env node
// Script to record API fixtures for testing.
//
// Usage (run from anywhere; fixtures are written to the repo-root `fixtures/` directory):
//   record-fixtures.ts <name> <version>             full signal set for one package version
//   record-fixtures.ts osv-vuln <id>                GET https://api.osv.dev/v1/vulns/{id}
//   record-fixtures.ts osv-batch <name> <version>   POST https://api.osv.dev/v1/querybatch
//   record-fixtures.ts npm-status <name>            status and body of the npm registry response
//   record-fixtures.ts deprecations [pkg@version[=name,name]]...
//                                                   deprecation message per version
//   record-fixtures.ts e18e-subset <name>...        mappings and replacement entries, verbatim,
//                                                   from the installed module-replacements manifests
//
// GITHUB_TOKEN is read from the environment, or from `.env.local` at the repo root.
// The token is never printed and never written into a fixture.

import { existsSync } from 'fs';
import { writeFile, mkdir, readFile } from 'fs/promises';
import { createRequire } from 'module';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURES_DIR = join(REPO_ROOT, 'fixtures');
const REQUEST_TIMEOUT_MS = 30_000;
const NPM_ABBREVIATED_ACCEPT = 'application/vnd.npm.install-v1+json';

/** Expected parser output for the deprecation messages in the prescriber design research table. */
const DESIGN_DEPRECATIONS: Readonly<Record<string, readonly string[]>> = {
  'node-sass@9.0.0': ['sass', 'sass-embedded'],
  'sourcemap-codec@1.4.8': ['@jridgewell/sourcemap-codec'],
  '@npmcli/move-file@2.0.1': ['@npmcli/fs'],
  'rollup-plugin-terser@7.0.2': ['@rollup/plugin-terser'],
  'eslint-loader@4.0.2': ['eslint-webpack-plugin'],
  'tslint@6.1.3': [],
  'inflight@1.0.6': [],
  'querystring@0.2.1': [],
  'uuid@3.4.0': [],
  'request@2.88.2': [],
};

interface FixtureSet {
  npm: {
    metadata: unknown;
    latest: unknown;
  };
  downloads: unknown;
  github?: unknown;
  osv: unknown;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function loadEnv(): void {
  const envFile = join(REPO_ROOT, '.env.local');
  if (process.env.GITHUB_TOKEN || !existsSync(envFile)) return;
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile);
  }
}

/** Refuses to write content that looks like it carries a credential. */
function assertNoSecrets(content: string, label: string): void {
  const token = process.env.GITHUB_TOKEN;
  const patterns: RegExp[] = [
    /\bauthorization\b\s*["']?\s*:/i,
    /\bbearer\s+[a-z0-9_\-.]{20,}/i,
    /\bgh[pousr]_[A-Za-z0-9]{20,}/,
    /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  ];
  const leaked =
    (token !== undefined && token.length > 0 && content.includes(token)) ||
    patterns.some((pattern) => pattern.test(content));
  if (leaked) {
    throw new Error(`Refusing to write ${label}: content looks like it contains a credential`);
  }
}

async function writeFixture(relPath: string, data: unknown): Promise<void> {
  const filepath = join(FIXTURES_DIR, relPath);
  const content = `${JSON.stringify(data, null, 2)}\n`;
  assertNoSecrets(content, relPath);
  await mkdir(dirname(filepath), { recursive: true });
  await writeFile(filepath, content);
  const size = Buffer.byteLength(content);
  console.log(`✓ Saved ${relative(REPO_ROOT, filepath)} (${size} bytes)`);
}

async function fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function fetchJsonOk(url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetchWithTimeout(url, init);
  if (!res.ok) {
    throw new Error(`${init.method ?? 'GET'} ${url} returned ${res.status} ${res.statusText}`);
  }
  return res.json();
}

function npmRegistryUrl(packageName: string): string {
  return `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
}

/** Splits `name@version` or `@scope/name@version` at the version separator. */
function splitSpec(spec: string): { name: string; version: string } {
  const at = spec.lastIndexOf('@');
  if (at <= 0) {
    throw new Error(`Expected <name>@<version>, got "${spec}"`);
  }
  return { name: spec.slice(0, at), version: spec.slice(at + 1) };
}

function safeFileName(packageName: string): string {
  return packageName.replace(/[@/]/g, '-');
}

// ---------------------------------------------------------------------------
// <name> <version>: full signal set (original command)
// ---------------------------------------------------------------------------

async function recordFixtures(packageName: string, version: string): Promise<void> {
  const fixtures: FixtureSet = {
    npm: { metadata: null, latest: null },
    downloads: null,
    github: null,
    osv: null,
  };

  console.log(`Recording fixtures for ${packageName}@${version}...`);

  // Fetch npm metadata
  try {
    const metadataRes = await fetchWithTimeout(npmRegistryUrl(packageName), {
      headers: {
        Accept: NPM_ABBREVIATED_ACCEPT,
      },
    });
    fixtures.npm.metadata = await metadataRes.json();
    console.log('✓ npm metadata');
  } catch (error) {
    console.error('✗ npm metadata:', error);
  }

  // Fetch npm latest
  try {
    const latestRes = await fetchWithTimeout(`${npmRegistryUrl(packageName)}/latest`);
    fixtures.npm.latest = await latestRes.json();
    console.log('✓ npm latest');
  } catch (error) {
    console.error('✗ npm latest:', error);
  }

  // Fetch downloads
  try {
    const downloadsUrl = `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`;
    const downloadsRes = await fetchWithTimeout(downloadsUrl);
    fixtures.downloads = await downloadsRes.json();
    console.log('✓ npm downloads');
  } catch (error) {
    console.error('✗ npm downloads:', error);
  }

  // Fetch GitHub data if repo is available
  const repoUrl = extractRepoUrl(fixtures.npm.latest);
  if (repoUrl) {
    const githubToken = process.env.GITHUB_TOKEN;
    if (githubToken) {
      try {
        const parsed = parseGitHubUrl(repoUrl);
        if (parsed) {
          const query = `
            query {
              repository(owner: "${parsed.owner}", name: "${parsed.name}") {
                isArchived
                isDisabled
                pushedAt
                latestRelease {
                  tagName
                  publishedAt
                }
              }
            }
          `;

          const githubRes = await fetchWithTimeout('https://api.github.com/graphql', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${githubToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ query }),
          });

          fixtures.github = await githubRes.json();
          console.log('✓ GitHub');
        }
      } catch (error) {
        console.error('✗ GitHub:', error);
      }
    } else {
      console.log('⊘ GitHub (no token)');
    }
  }

  // Fetch OSV vulnerabilities
  try {
    const osvRes = await fetchWithTimeout('https://api.osv.dev/v1/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        package: {
          name: packageName,
          ecosystem: 'npm',
        },
        version,
      }),
    });
    fixtures.osv = await osvRes.json();
    console.log('✓ OSV');
  } catch (error) {
    console.error('✗ OSV:', error);
  }

  await writeFixture(`${safeFileName(packageName)}@${version}.json`, fixtures);
}

function extractRepoUrl(latest: any): string | null {
  if (!latest?.repository) return null;

  if (typeof latest.repository === 'string') {
    return latest.repository;
  }

  if (typeof latest.repository === 'object' && latest.repository.url) {
    return latest.repository.url;
  }

  return null;
}

function parseGitHubUrl(url: string): { owner: string; name: string } | null {
  try {
    // Handle various GitHub URL formats
    let normalized = url;
    if (url.startsWith('github:')) {
      normalized = `https://github.com/${url.slice(7)}`;
    }
    if (url.startsWith('git+')) {
      normalized = url.slice(4);
    }
    if (url.startsWith('git://')) {
      normalized = url.replace('git://', 'https://');
    }
    if (normalized.endsWith('.git')) {
      normalized = normalized.slice(0, -4);
    }

    const urlObj = new URL(normalized);
    if (urlObj.hostname !== 'github.com') return null;

    const parts = urlObj.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;

    return {
      owner: parts[0]!,
      name: parts[1]!,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// osv-vuln <id>: full OSV record, verbatim response body
// ---------------------------------------------------------------------------

async function recordOsvVuln(id: string): Promise<void> {
  const url = `https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`;
  const record = await fetchJsonOk(url);
  await writeFixture(join('osv', `${id}.json`), record);
}

// ---------------------------------------------------------------------------
// osv-batch <name> <version>: querybatch response (IDs and `modified` only), verbatim
// ---------------------------------------------------------------------------

async function recordOsvBatch(packageName: string, version: string): Promise<void> {
  const body = await fetchJsonOk('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      queries: [{ package: { name: packageName, ecosystem: 'npm' }, version }],
    }),
  });
  await writeFixture(join('osv', `querybatch-${safeFileName(packageName)}@${version}.json`), body);
}

// ---------------------------------------------------------------------------
// npm-status <name>: status and body of the abbreviated-metadata request
// ---------------------------------------------------------------------------

async function recordNpmStatus(packageName: string): Promise<void> {
  const url = npmRegistryUrl(packageName);
  const res = await fetchWithTimeout(url, { headers: { Accept: NPM_ABBREVIATED_ACCEPT } });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Keep the raw text when the body is not JSON.
  }
  const prefix = res.status === 404 ? 'not-found' : `status-${res.status}`;
  await writeFixture(join('npm', `${prefix}-${safeFileName(packageName)}.json`), {
    url,
    status: res.status,
    body,
  });
}

// ---------------------------------------------------------------------------
// deprecations [pkg@version[=name,name]]...: live deprecation message per version
// ---------------------------------------------------------------------------

interface DeprecationEntry {
  spec: string;
  name: string;
  version: string;
  message: string | null;
  expectedNames: string[] | null;
}

function parseDeprecationArg(arg: string): { spec: string; expectedNames: string[] | null } {
  const eq = arg.indexOf('=');
  if (eq === -1) {
    const expected = DESIGN_DEPRECATIONS[arg];
    return { spec: arg, expectedNames: expected ? [...expected] : null };
  }
  const names = arg
    .slice(eq + 1)
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  return { spec: arg.slice(0, eq), expectedNames: names };
}

async function fetchDeprecationMessage(name: string, version: string): Promise<string | null> {
  const metadata = (await fetchJsonOk(npmRegistryUrl(name), {
    headers: { Accept: NPM_ABBREVIATED_ACCEPT },
  })) as { versions?: Record<string, { deprecated?: unknown }> };
  const entry = metadata.versions?.[version];
  if (!entry) {
    throw new Error(`${name}@${version} is not published on npm`);
  }
  return typeof entry.deprecated === 'string' ? entry.deprecated : null;
}

async function recordDeprecations(args: readonly string[]): Promise<void> {
  const requested = args.length > 0 ? args : Object.keys(DESIGN_DEPRECATIONS);
  const entries: DeprecationEntry[] = [];
  for (const arg of requested) {
    const { spec, expectedNames } = parseDeprecationArg(arg);
    const { name, version } = splitSpec(spec);
    const message = await fetchDeprecationMessage(name, version);
    console.log(`✓ ${spec}: ${message === null ? '(not deprecated)' : JSON.stringify(message)}`);
    entries.push({ spec, name, version, message, expectedNames });
  }
  await writeFixture(join('npm', 'deprecation-messages.json'), {
    recordedAt: new Date().toISOString(),
    source: 'abbreviated npm registry metadata, versions[<version>].deprecated',
    entries,
  });
}

// ---------------------------------------------------------------------------
// e18e-subset <name>...: verbatim mappings and replacement entries per manifest
// ---------------------------------------------------------------------------

interface RawManifest {
  mappings: Record<string, { replacements?: unknown }>;
  replacements: Record<string, unknown>;
}

const E18E_MANIFESTS = [
  { key: 'preferred', file: 'preferred.json' },
  { key: 'native', file: 'native.json' },
  { key: 'microUtilities', file: 'micro-utilities.json' },
] as const;

async function recordE18eSubset(names: readonly string[]): Promise<void> {
  const require = createRequire(import.meta.url);
  const manifestsDir = dirname(require.resolve('module-replacements/manifests/preferred.json'));
  const pkg = JSON.parse(await readFile(join(manifestsDir, '..', 'package.json'), 'utf8')) as {
    name: string;
    version: string;
  };

  const found = new Set<string>();
  const manifests: Record<string, RawManifest> = {};

  for (const { key, file } of E18E_MANIFESTS) {
    const raw = JSON.parse(await readFile(join(manifestsDir, file), 'utf8')) as RawManifest;
    const subset: RawManifest = { mappings: {}, replacements: {} };
    for (const name of names) {
      const mapping = raw.mappings[name];
      if (mapping === undefined) continue;
      found.add(name);
      subset.mappings[name] = mapping;
      const ids = Array.isArray(mapping.replacements) ? mapping.replacements : [];
      for (const id of ids) {
        if (typeof id !== 'string' || id in subset.replacements) continue;
        const entry = raw.replacements[id];
        if (entry === undefined) {
          console.warn(`⚠ ${file}: ${name} references missing replacement "${id}"`);
          continue;
        }
        subset.replacements[id] = entry;
      }
    }
    manifests[key] = subset;
    console.log(
      `✓ ${file}: ${Object.keys(subset.mappings).length} mappings, ` +
        `${Object.keys(subset.replacements).length} replacements`
    );
  }

  const missing = names.filter((name) => !found.has(name));
  if (missing.length > 0) {
    throw new Error(`Not mapped in any manifest: ${missing.join(', ')}`);
  }

  await writeFixture(join('e18e', 'manifests-subset.json'), {
    source: { package: pkg.name, version: pkg.version },
    packages: names,
    manifests,
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function usage(): never {
  console.error(`Usage:
  record-fixtures.ts <name> <version>
  record-fixtures.ts osv-vuln <id>
  record-fixtures.ts osv-batch <name> <version>
  record-fixtures.ts npm-status <name>
  record-fixtures.ts deprecations [pkg@version[=name,name]]...
  record-fixtures.ts e18e-subset <name>...
Example: record-fixtures.ts lodash 4.17.21`);
  process.exit(1);
}

async function main(args: readonly string[]): Promise<void> {
  loadEnv();
  const [command, ...rest] = args;
  switch (command) {
    case 'osv-vuln':
      if (rest.length !== 1) usage();
      return recordOsvVuln(rest[0]!);
    case 'osv-batch':
      if (rest.length !== 2) usage();
      return recordOsvBatch(rest[0]!, rest[1]!);
    case 'npm-status':
      if (rest.length !== 1) usage();
      return recordNpmStatus(rest[0]!);
    case 'deprecations':
      return recordDeprecations(rest);
    case 'e18e-subset':
      if (rest.length === 0) usage();
      return recordE18eSubset(rest);
    default:
      if (args.length < 2) usage();
      return recordFixtures(args[0]!, args[1]!);
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error('Failed to record fixtures:', error instanceof Error ? error.message : error);
  process.exit(1);
});
