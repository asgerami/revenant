import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PackageSignals, ScanEvent, ScanSummary } from '@revenant/core';
import { createServer, type ServerDeps } from './index.js';

const NOW = new Date('2025-01-01T00:00:00Z');
const signals = (name: string): PackageSignals => ({
  name,
  resolvedVersion: '1.0.0',
  deprecatedMessage: 'use other',
  lastPublishAt: new Date('2020-01-01T00:00:00Z'),
  repoUrl: null,
  repoStatus: 'unknown',
  lastCommitAt: null,
  weeklyDownloads: 5,
  vulns: [],
  e18e: null,
  fetchedAt: NOW,
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'revenant-mcp-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function connect(deps: ServerDeps) {
  const server = createServer(deps);
  const client = new Client({ name: 't', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: unknown) => {
    const res = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    return { isError: res.isError === true, text: res.content[0]?.text ?? '' };
  };
  return { client, call };
}

function result(name: string, state: 'ALIVE' | 'DEAD' | 'ZOMBIE' | 'DYING', score: number): ScanEvent {
  return {
    type: 'result',
    dependency: { name, range: '^1', resolvedVersion: '1.0.0', kind: 'prod' },
    signals: signals(name),
    verdict: { state, score, reasons: [], epitaph: '' },
    prescriptions: { packageName: name, state, prescriptions: [], rejected: [], complete: true },
    warnings: [],
    complete: true,
  };
}

function fakeScan(events: ScanEvent[], seen: unknown[] = []) {
  return ((input: unknown, options: unknown) => {
    seen.push({ input, options });
    const summary: ScanSummary = {
      input: { type: 'local', root: '/x' },
      evaluationTime: NOW,
      totalDependencies: events.length,
      resultCount: events.length,
      errorCount: 0,
      stateCounts: { ALIVE: 1, DORMANT: 0, DYING: 1, DEAD: 1, ZOMBIE: 1 },
      warnings: [],
      complete: true,
    };
    return (async function* () {
      for (const e of events) yield e;
      return summary;
    })();
  }) as never;
}

describe('revenant-mcp server', () => {
  it('lists the five tools with object schemas', async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'classify_package',
      'find_usages',
      'get_replacements',
      'scan_repo',
      'verify_migration',
    ]);
    for (const t of tools) expect(t.inputSchema.type).toBe('object');
  });

  it('scan_repo sorts worst-first, serializes dates and passes the token only via options', async () => {
    const seen: unknown[] = [];
    const { call } = await connect({
      githubToken: 'ghp_secrettokensecrettokensecret',
      scan: {
        scan: fakeScan(
          [result('a', 'ALIVE', 1), result('b', 'DEAD', 50), result('c', 'ZOMBIE', 10), result('d', 'DEAD', 90)],
          seen
        ),
      },
    });
    const res = await call('scan_repo', { path: dir });
    expect(res.isError).toBe(false);
    expect(res.text).not.toContain('ghp_secret');
    const body = JSON.parse(res.text);
    expect(body.results.map((r: { dependency: { name: string } }) => r.dependency.name)).toEqual(['c', 'd', 'b', 'a']);
    expect(body.summary.evaluationTime).toBe(NOW.toISOString());
    expect(body.warnings).toEqual([]);
    expect(seen[0]).toMatchObject({ input: { type: 'local', path: dir }, options: { githubToken: 'ghp_secrettokensecrettokensecret' } });
  });

  it('scan_repo validates xor input and directories', async () => {
    const { call } = await connect({ scan: { scan: fakeScan([]) } });
    expect((await call('scan_repo', {})).isError).toBe(true);
    expect((await call('scan_repo', { path: dir, repo: 'a/b' })).isError).toBe(true);
    expect((await call('scan_repo', { path: join(dir, 'missing') })).text).toContain('does not exist');
    expect((await call('scan_repo', { repo: 'a/b' })).isError).toBe(false);
  });

  it('scan_repo failures never leak stack traces or tokens', async () => {
    const boom = (() => {
      throw new Error('failed with Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz\n at stack');
    }) as never;
    const { call } = await connect({ scan: { scan: boom } });
    const res = await call('scan_repo', { repo: 'a/b' });
    expect(res.isError).toBe(true);
    expect(res.text).not.toContain('ghp_');
    expect(res.text).not.toContain('stack');
  });

  it('classify_package classifies at the boundary time', async () => {
    const { call } = await connect({
      classify: { fetchSignals: async (n) => signals(n), now: () => NOW },
    });
    const res = await call('classify_package', { name: 'old-pkg', version: '1.0.0' });
    expect(res.isError).toBe(false);
    const body = JSON.parse(res.text);
    expect(body.verdict.state).toBe('DEAD');
    expect(body.signals.lastPublishAt).toBe('2020-01-01T00:00:00.000Z');
    for (const bad of [{ name: 'Bad Name', version: '1.0.0' }, { name: 'x', version: '' }, { name: '../x', version: '1' }]) {
      expect((await call('classify_package', bad)).isError).toBe(true);
    }
  });

  it('get_replacements resolves latest, then prescribes', async () => {
    const calls: string[] = [];
    const { call } = await connect({
      replacements: {
        latestVersion: async (n) => (calls.push(`latest:${n}`), '2.0.0'),
        fetchSignals: async (n, v) => (calls.push(`signals:${n}@${v}`), signals(n)),
        index: () => ({}) as never,
        fetcher: () => ({}) as never,
        prescribe: async (s) => ({ packageName: s.name, state: 'DEAD', prescriptions: [], rejected: [], complete: true }),
        now: () => NOW,
      },
    });
    const res = await call('get_replacements', { name: '@scope/pkg' });
    expect(res.isError).toBe(false);
    expect(calls).toEqual(['latest:@scope/pkg', 'signals:@scope/pkg@2.0.0']);
    expect(JSON.parse(res.text)).toMatchObject({ version: '2.0.0', state: 'DEAD' });
    expect((await call('get_replacements', { name: 'NOPE!' })).isError).toBe(true);
  });

  it('find_usages and verify_migration validate then delegate', async () => {
    const got: unknown[] = [];
    const { call } = await connect({
      findUsages: async (i) => (got.push(i), { matches: [{ file: 'a.ts', line: 1, text: 'x' }] }),
      verifyMigration: async (i) => (
        got.push(i),
        { passed: true, exitCode: 0, durationMs: 1, counts: { passed: 1, failed: 0 }, outputTail: [], timedOut: false }
      ),
    });
    expect(JSON.parse((await call('find_usages', { path: dir, name: 'lodash' })).text).matches).toHaveLength(1);
    expect(JSON.parse((await call('verify_migration', { path: dir })).text).passed).toBe(true);
    expect((await call('find_usages', { path: dir, name: 'bad name' })).isError).toBe(true);
    expect((await call('find_usages', { path: join(dir, 'nope'), name: 'x' })).isError).toBe(true);
    expect((await call('verify_migration', { path: dir, command: 5 })).isError).toBe(true);
    expect(got).toEqual([{ path: dir, name: 'lodash' }, { path: dir }]);
  });

  it('rejects unknown tools', async () => {
    const { call } = await connect({});
    expect((await call('nope', {})).isError).toBe(true);
  });
});
