/**
 * verify_migration: run the user's own test command inside a given project directory.
 *
 * Trust model
 * - It runs the project's own test command (default `npm test`). It never installs packages.
 * - cwd is always the resolved, existing directory the caller gave.
 * - The command is split into argv by a small quote-aware tokenizer and started with
 *   `shell: false`. Commands containing shell control operators (`;`, `&&`, `||`, `|`,
 *   backticks, `$(`) or newlines are refused, even inside quotes.
 * - The child gets a minimal env allowlist (PATH, HOME, NODE_ENV, CI, TMPDIR), never the
 *   parent's secrets. `npm_config_ignore_scripts` is set only if `ignoreScripts: true`.
 * - The child runs in its own process group; on timeout the whole group gets SIGKILL.
 * - Only the last 50 lines of output are kept, each capped in length.
 */
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';

export interface ChildLike {
  stdout: NodeJS.EventEmitter | null;
  stderr: NodeJS.EventEmitter | null;
  on(event: 'close', cb: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  /** Must kill the whole process group. */
  kill(): void;
}
export type Runner = (
  file: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; shell: false; detached: boolean },
) => ChildLike;

export interface VerifyResult {
  passed: boolean;
  exitCode: number | null;
  durationMs: number;
  counts: { passed: number | null; failed: number | null };
  outputTail: string[];
  timedOut: boolean;
}

export const DEFAULT_COMMAND = 'npm test';
export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
export const TAIL_LINES = 50;
export const MAX_LINE_CHARS = 500;
const FORBIDDEN = /;|&&|\|\||\||`|\$\(|[\r\n]/;
const ENV_ALLOWLIST = ['PATH', 'HOME', 'NODE_ENV', 'TMPDIR'];

export function tokenize(command: string): string[] {
  const out: string[] = [];
  let cur = '';
  let has = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < command.length) cur += command[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c; has = true;
    } else if (c === '\\' && i + 1 < command.length) {
      cur += command[++i]; has = true;
    } else if (c === ' ' || c === '\t') {
      if (has || cur) { out.push(cur); cur = ''; has = false; }
    } else {
      cur += c; has = true;
    }
  }
  if (quote) throw new Error('Unterminated quote in command');
  if (has || cur) out.push(cur);
  return out;
}

export function buildEnv(ignoreScripts = false, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of ENV_ALLOWLIST) {
    const v = source[k];
    if (v !== undefined) env[k] = v;
  }
  env.CI = source.CI ?? 'true';
  if (ignoreScripts) env.npm_config_ignore_scripts = 'true';
  return env;
}

// Matching the ESC control character is the point: ANSI colour codes are stripped from test output.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

class Collector {
  tail: string[] = [];
  passed: number | null = null;
  failed: number | null = null;
  private pending = new Map<string, string>();

  push(stream: string, chunk: string): void {
    const parts = ((this.pending.get(stream) ?? '') + chunk).split(/\r?\n/);
    let rest = parts.pop() ?? '';
    if (rest.length > 4096) rest = rest.slice(0, 4096);
    this.pending.set(stream, rest);
    for (const l of parts) this.line(l);
  }
  flush(): void {
    for (const rest of this.pending.values()) if (rest) this.line(rest);
    this.pending.clear();
  }
  line(raw: string): void {
    const clean = raw.replace(ANSI, '');
    this.tail.push(clean.length > MAX_LINE_CHARS ? clean.slice(0, MAX_LINE_CHARS) + '…' : clean);
    if (this.tail.length > TAIL_LINES) this.tail.shift();
    this.parse(clean);
  }
  private parse(l: string): void {
    // vitest: "Tests  1 failed | 5 passed (6)"; jest: "Tests:       1 failed, 5 passed, 6 total"
    const t = /^\s*Tests:?\s+(.*)$/.exec(l);
    if (t) {
      const p = /(\d+)\s+passed/.exec(t[1] as string);
      const f = /(\d+)\s+failed/.exec(t[1] as string);
      if (p || f) {
        this.passed = p ? Number(p[1]) : 0;
        this.failed = f ? Number(f[1]) : 0;
      }
      return;
    }
    // mocha: "5 passing (20ms)" / "1 failing"
    const mp = /^\s*(\d+)\s+passing\b/.exec(l);
    if (mp) { this.passed = Number(mp[1]); this.failed ??= 0; return; }
    const mf = /^\s*(\d+)\s+failing\b/.exec(l);
    if (mf) { this.failed = Number(mf[1]); this.passed ??= 0; return; }
    // node:test spec reporter: "ℹ pass 9" / "ℹ fail 0"; TAP reporter: "# pass 9" / "# fail 0"
    const nt = /^\s*(?:ℹ|#)\s+(pass|fail)\s+(\d+)\s*$/.exec(l);
    if (nt) {
      if (nt[1] === 'pass') { this.passed = Number(nt[2]); this.failed ??= 0; }
      else { this.failed = Number(nt[2]); this.passed ??= 0; }
    }
  }
}

export const defaultRunner: Runner = (file, args, options) => {
  const child = spawn(file, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    stdout: child.stdout,
    stderr: child.stderr,
    on: ((ev: string, cb: never) => child.on(ev, cb)) as ChildLike['on'],
    kill() {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    },
  };
};

export async function verifyMigration(input: {
  path: string;
  command?: string;
  timeoutMs?: number;
  runner?: Runner;
  ignoreScripts?: boolean;
}): Promise<VerifyResult> {
  const command = (input.command ?? DEFAULT_COMMAND).trim();
  if (FORBIDDEN.test(command)) {
    throw new Error('Command refused: shell control operators (; && || | ` $( ) and newlines are not allowed');
  }
  const argv = tokenize(command);
  const file = argv[0];
  if (!file) throw new Error('Command is empty');
  if (typeof input.path !== 'string' || input.path === '') throw new Error('path is required');
  const cwd = path.resolve(input.path);
  let st;
  try {
    st = await stat(cwd);
  } catch {
    throw new Error(`Path does not exist: ${cwd}`);
  }
  if (!st.isDirectory()) throw new Error(`Path is not a directory: ${cwd}`);
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs must be a positive number');

  const runner = input.runner ?? defaultRunner;
  const col = new Collector();
  const started = Date.now();

  return new Promise<VerifyResult>((resolve) => {
    let done = false;
    let timedOut = false;
    // Declared before `finish` (which clears it) and assigned once the child is running.
    // eslint-disable-next-line prefer-const
    let timer: NodeJS.Timeout | undefined;
    const finish = (exitCode: number | null) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      col.flush();
      resolve({
        passed: exitCode === 0 && !timedOut,
        exitCode,
        durationMs: Date.now() - started,
        counts: { passed: col.passed, failed: col.failed },
        outputTail: col.tail,
        timedOut,
      });
    };

    let child: ChildLike;
    try {
      child = runner(file, argv.slice(1), {
        cwd,
        env: buildEnv(input.ignoreScripts === true),
        shell: false,
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      col.line(`Failed to start: ${(err as Error).message}`);
      finish(null);
      return;
    }
    for (const [name, s] of [['out', child.stdout], ['err', child.stderr]] as const) {
      s?.on('data', (d: Buffer | string) => col.push(name, d.toString()));
    }
    child.on('error', (err) => {
      col.line(`Failed to run: ${err.message}`);
      finish(null);
    });
    child.on('close', (code) => finish(code));
    timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* already gone */ }
      finish(null);
    }, timeoutMs);
  });
}
