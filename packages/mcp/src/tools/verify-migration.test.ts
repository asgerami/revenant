import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildEnv, tokenize, verifyMigration, type ChildLike, type Runner } from './verify-migration.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'vm-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function fake(opts: { out?: string; err?: string; code?: number | null; hang?: boolean; fail?: Error }) {
  const calls: { file: string; args: string[]; cwd: string; env: Record<string, string>; killed: boolean }[] = [];
  const runner: Runner = (file, args, o) => {
    const rec = { file, args, cwd: o.cwd, env: o.env, killed: false };
    calls.push(rec);
    const c = new EventEmitter() as EventEmitter & ChildLike;
    const stdout = new EventEmitter(); const stderr = new EventEmitter();
    Object.assign(c, { stdout, stderr, kill: () => { rec.killed = true; } });
    setImmediate(() => {
      if (opts.fail) return void c.emit('error', opts.fail);
      if (opts.out) stdout.emit('data', Buffer.from(opts.out));
      if (opts.err) stderr.emit('data', opts.err);
      if (!opts.hang) c.emit('close', opts.code ?? 0, null);
    });
    return c;
  };
  return { runner, calls };
}

describe('verifyMigration with fake runner', () => {
  it('reports success with vitest counts and default command', async () => {
    const f = fake({ out: ' Test Files  1 passed (1)\n      Tests  5 passed (5)\n' });
    const r = await verifyMigration({ path: dir, runner: f.runner });
    expect(r).toMatchObject({ passed: true, exitCode: 0, timedOut: false, counts: { passed: 5, failed: 0 } });
    expect(f.calls[0]).toMatchObject({ file: 'npm', args: ['test'], cwd: path.resolve(dir) });
  });
  it('reports failure with jest counts, stripping ANSI', async () => {
    const f = fake({ err: '\u001b[31mTests:       2 failed, 7 passed, 9 total\u001b[0m\n', code: 1 });
    const r = await verifyMigration({ path: dir, runner: f.runner, command: 'npx jest' });
    expect(r.passed).toBe(false);
    expect(r.exitCode).toBe(1);
    expect(r.counts).toEqual({ passed: 7, failed: 2 });
    expect(r.outputTail[0]).toBe('Tests:       2 failed, 7 passed, 9 total');
  });
  it('parses vitest mixed and mocha summaries; null when absent', async () => {
    expect((await verifyMigration({ path: dir, runner: fake({ out: 'Tests  1 failed | 5 passed (6)\n' }).runner })).counts).toEqual({ passed: 5, failed: 1 });
    expect((await verifyMigration({ path: dir, runner: fake({ out: '  5 passing (20ms)\n  1 failing\n' }).runner })).counts).toEqual({ passed: 5, failed: 1 });
    expect((await verifyMigration({ path: dir, runner: fake({ out: 'hello' }).runner })).counts).toEqual({ passed: null, failed: null });
  });

  it('parses node:test spec and TAP summaries', async () => {
    const spec = 'ℹ tests 9\nℹ suites 2\nℹ pass 8\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0\n';
    expect((await verifyMigration({ path: dir, runner: fake({ out: spec, code: 1 }).runner })).counts).toEqual({ passed: 8, failed: 1 });
    const tap = 'TAP version 13\nok 1 - a\n1..9\n# tests 9\n# pass 9\n# fail 0\n# duration_ms 372\n';
    expect((await verifyMigration({ path: dir, runner: fake({ out: tap }).runner })).counts).toEqual({ passed: 9, failed: 0 });
    // node:test's other summary lines and test titles that mention "pass" are not counts
    expect((await verifyMigration({ path: dir, runner: fake({ out: '  ✔ should pass 3 checks\nℹ tests 3\n' }).runner })).counts).toEqual({ passed: null, failed: null });
  });
  it('kills and reports timeout', async () => {
    const f = fake({ hang: true });
    const r = await verifyMigration({ path: dir, runner: f.runner, timeoutMs: 50 });
    expect(r).toMatchObject({ passed: false, exitCode: null, timedOut: true });
    expect(f.calls[0]?.killed).toBe(true);
  });
  it('reports spawn errors', async () => {
    const r = await verifyMigration({ path: dir, runner: fake({ fail: new Error('ENOENT') }).runner });
    expect(r.passed).toBe(false);
    expect(r.outputTail.join('\n')).toContain('ENOENT');
  });
  it('keeps only the last 50 lines and caps line length', async () => {
    const out = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n') + '\n' + 'x'.repeat(5000) + '\n';
    const r = await verifyMigration({ path: dir, runner: fake({ out }).runner });
    expect(r.outputTail).toHaveLength(50);
    expect(r.outputTail[0]).toBe('line 151');
    expect(r.outputTail[49]?.length).toBeLessThanOrEqual(501);
  });
  it('passes a minimal env without secrets', async () => {
    process.env.REVENANT_TEST_SECRET = 's3cret';
    try {
      const f = fake({});
      await verifyMigration({ path: dir, runner: f.runner });
      expect(f.calls[0]?.env).not.toHaveProperty('REVENANT_TEST_SECRET');
      expect(Object.keys(f.calls[0]?.env ?? {}).every((k) => ['PATH', 'HOME', 'NODE_ENV', 'CI', 'TMPDIR'].includes(k))).toBe(true);
      expect(f.calls[0]?.env).not.toHaveProperty('npm_config_ignore_scripts');
      const g = fake({});
      await verifyMigration({ path: dir, runner: g.runner, ignoreScripts: true });
      expect(g.calls[0]?.env.npm_config_ignore_scripts).toBe('true');
    } finally { delete process.env.REVENANT_TEST_SECRET; }
  });
});

describe('refusals and validation', () => {
  it.each(['npm test; rm -rf /', 'a && b', 'a || b', 'a | b', 'echo `id`', 'echo $(id)', 'a\nb', 'echo ";"'])('rejects %j', async (cmd) => {
    const f = fake({});
    await expect(verifyMigration({ path: dir, command: cmd, runner: f.runner })).rejects.toThrow(/refused/);
    expect(f.calls).toHaveLength(0);
  });
  it('rejects missing dir, file path, empty command, bad timeout', async () => {
    const f = fake({});
    await expect(verifyMigration({ path: path.join(dir, 'no'), runner: f.runner })).rejects.toThrow(/does not exist/);
    await writeFile(path.join(dir, 'f'), '');
    await expect(verifyMigration({ path: path.join(dir, 'f'), runner: f.runner })).rejects.toThrow(/not a directory/);
    await expect(verifyMigration({ path: dir, command: '   ', runner: f.runner })).rejects.toThrow(/empty/);
    await expect(verifyMigration({ path: dir, timeoutMs: 0, runner: f.runner })).rejects.toThrow(/timeoutMs/);
    expect(f.calls).toHaveLength(0);
  });
  it('resolves relative paths to cwd', async () => {
    const f = fake({});
    await verifyMigration({ path: path.relative(process.cwd(), dir), runner: f.runner });
    expect(f.calls[0]?.cwd).toBe(path.resolve(dir));
  });
});

describe('tokenize / buildEnv', () => {
  it('handles quotes and escapes', () => {
    expect(tokenize(`node -e "console.log('a b')" 'x y' z\\ w ""`)).toEqual(['node', '-e', "console.log('a b')", 'x y', 'z w', '']);
    expect(() => tokenize('a "b')).toThrow(/Unterminated/);
  });
  it('allowlists env', () => {
    expect(buildEnv(false, { PATH: '/bin', SECRET: 'x', CI: '1' })).toEqual({ PATH: '/bin', CI: '1' });
  });
});

describe('real process', () => {
  it('runs in the given cwd and reports exit code', async () => {
    const r = await verifyMigration({ path: dir, command: `node -e "process.exitCode=3,console.log(process.cwd())"` });
    expect(r.exitCode).toBe(3);
    expect(r.passed).toBe(false);
    expect(r.outputTail.join('')).toContain(path.basename(dir));
  });
  it('kills a hung process on timeout', async () => {
    const r = await verifyMigration({ path: dir, command: `node -e "setInterval(()=>{},1000)"`, timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(r.passed).toBe(false);
    expect(r.durationMs).toBeLessThan(5000);
  });
});
