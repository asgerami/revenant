import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ScanInputError, ScanLoadingError, ScanManifestError } from './errors.js';
import { loadLocalRepository, type LocalLoaderFs } from './local-loader.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'revenant-local-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('loadLocalRepository', () => {
  it('reads only recognized root files', async () => {
    await writeFile(join(dir, 'package.json'), '{"name":"x"}');
    await writeFile(join(dir, 'yarn.lock'), '# lock');
    await writeFile(join(dir, 'other.txt'), 'nope');
    await mkdir(join(dir, 'sub'));
    await writeFile(join(dir, 'sub', 'package.json'), '{}');
    const repo = await loadLocalRepository(dir);
    expect([...repo.files.keys()].sort()).toEqual(['package.json', 'yarn.lock']);
    expect(repo.identity.type).toBe('local');
    expect(repo.files.get('package.json')).toBe('{"name":"x"}');
  });

  it('rejects missing, non-directory and symlinked roots', async () => {
    await expect(loadLocalRepository(join(dir, 'nope'))).rejects.toMatchObject({ code: 'local-path-not-found' });
    await writeFile(join(dir, 'f'), '');
    await expect(loadLocalRepository(join(dir, 'f'))).rejects.toMatchObject({ code: 'local-path-not-directory' });
    await symlink(dir, join(dir, 'link'));
    const err = await loadLocalRepository(join(dir, 'link')).catch((e) => e);
    expect(err).toBeInstanceOf(ScanInputError);
    expect(err.code).toBe('local-path-symlink');
    await expect(loadLocalRepository('')).rejects.toMatchObject({ code: 'invalid-local-path' });
  });

  it('reports a missing package.json', async () => {
    await expect(loadLocalRepository(dir)).rejects.toBeInstanceOf(ScanManifestError);
  });

  it('rejects a symlinked recognized file, including one pointing outside', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'revenant-out-'));
    try {
      await writeFile(join(outside, 'secret'), '{}');
      await symlink(join(outside, 'secret'), join(dir, 'package.json'));
      await expect(loadLocalRepository(dir)).rejects.toMatchObject({ code: 'file-symlink' });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('rejects a directory named like a lockfile', async () => {
    await writeFile(join(dir, 'package.json'), '{}');
    await mkdir(join(dir, 'yarn.lock'));
    await expect(loadLocalRepository(dir)).rejects.toMatchObject({ code: 'file-not-regular' });
  });

  it('enforces injectable size limits', async () => {
    await writeFile(join(dir, 'package.json'), '{"name":"abcdef"}');
    await expect(loadLocalRepository(dir, { limits: { manifestBytes: 5 } })).rejects.toMatchObject({
      code: 'file-too-large',
    });
    await writeFile(join(dir, 'package.json'), '{}');
    await writeFile(join(dir, 'yarn.lock'), 'x'.repeat(20));
    const err = await loadLocalRepository(dir, { limits: { lockfileBytes: 10 } }).catch((e) => e);
    expect(err).toBeInstanceOf(ScanLoadingError);
    expect(err.code).toBe('file-too-large');
  });

  it('maps an unreadable package.json to manifest-unreadable', async () => {
    await writeFile(join(dir, 'package.json'), '{}');
    const fsImpl: LocalLoaderFs = {
      lstat: (p) => import('node:fs/promises').then((m) => m.lstat(p)),
      realpath: (p) => import('node:fs/promises').then((m) => m.realpath(p)),
      readFile: async () => {
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      },
    };
    await expect(loadLocalRepository(dir, { fsImpl })).rejects.toMatchObject({ code: 'manifest-unreadable' });
  });

  it('stops before the next read when aborted', async () => {
    await writeFile(join(dir, 'package.json'), '{}');
    const ctl = new AbortController();
    ctl.abort(new Error('stop'));
    await expect(loadLocalRepository(dir, { signal: ctl.signal })).rejects.toThrow('stop');

    const reads: string[] = [];
    const ctl2 = new AbortController();
    const fsImpl: LocalLoaderFs = {
      lstat: (p) => import('node:fs/promises').then((m) => m.lstat(p)),
      realpath: (p) => import('node:fs/promises').then((m) => m.realpath(p)),
      readFile: async (p) => {
        reads.push(p);
        ctl2.abort(new Error('mid'));
        return new TextEncoder().encode('{}');
      },
    };
    await writeFile(join(dir, 'yarn.lock'), '');
    await expect(loadLocalRepository(dir, { fsImpl, signal: ctl2.signal })).rejects.toThrow('mid');
    expect(reads).toHaveLength(1);
  });
});
