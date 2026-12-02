import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findUsages, MAX_MATCHES, MAX_FILES, MAX_FILE_BYTES } from './find-usages.js';

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'fu-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function put(rel: string, content: string) {
  const f = path.join(root, rel);
  await mkdir(path.dirname(f), { recursive: true });
  await writeFile(f, content);
}
const lines = async (name: string) => (await findUsages({ path: root, name })).matches.map((m) => `${m.file}:${m.line}`);

describe('findUsages import forms', () => {
  it('finds every form', async () => {
    await put('a.ts', [
      "import x from 'lodash';",
      "import 'lodash';",
      "export * from 'lodash';",
      "export { a } from \"lodash\";",
      "const y = require('lodash');",
      "const z = await import('lodash');",
      "import type { T } from 'lodash';",
      "import {",
      "  a,",
      "} from 'lodash';",
    ].join('\n'));
    expect(await lines('lodash')).toEqual(['a.ts:1', 'a.ts:2', 'a.ts:3', 'a.ts:4', 'a.ts:5', 'a.ts:6', 'a.ts:7', 'a.ts:10']);
  });
  it('returns text and handles subpaths and scoped names', async () => {
    await put('src/b.js', "import f from 'lodash/fp/map';\nimport { x } from '@scope/pkg/deep';\nrequire('@scope/pkg');");
    const r = await findUsages({ path: root, name: 'lodash' });
    expect(r.matches).toEqual([{ file: 'src/b.js', line: 1, text: "import f from 'lodash/fp/map';" }]);
    expect(await lines('@scope/pkg')).toEqual(['src/b.js:2', 'src/b.js:3']);
  });
  it('scans all supported extensions', async () => {
    for (const e of ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte']) await put(`f.${e}`, "import 'p';");
    await put('f.md', "import 'p';");
    expect((await lines('p')).length).toBe(10);
  });
});

describe('false-positive guards', () => {
  it('does not match prefixed or similar packages', async () => {
    await put('a.js', [
      "import a from 'lodash-es';", "import b from 'lodash.merge';", "import c from '@x/lodash';",
      "import d from 'my-lodash';", "const e = 'lodash';", "foo('lodash');", "import f from 'lodashx/y';",
    ].join('\n'));
    expect(await lines('lodash')).toEqual([]);
  });
  it('escapes regex characters in names', async () => {
    await put('a.js', "import a from 'lodashXmerge';\nimport b from 'lodash.merge';");
    expect(await lines('lodash.merge')).toEqual(['a.js:2']);
  });
  it('ignores comments', async () => {
    await put('a.ts', "// import a from 'lodash';\n/* require('lodash');\nimport 'lodash'; */\nconst u = 'http://x'; import 'lodash';");
    await put('c.vue', "<!-- import a from 'lodash' -->\n<script>import 'lodash'</script>");
    expect(await lines('lodash')).toEqual(['a.ts:4', 'c.vue:2']);
  });
});

describe('walk rules', () => {
  it('skips ignored dirs and symlinks', async () => {
    for (const d of ['node_modules/m', '.git', 'dist', 'build', '.next', 'coverage']) await put(`${d}/i.js`, "import 'p';");
    await put('keep/i.js', "import 'p';");
    await mkdir(path.join(root, 'real'));
    await put('real/r.js', "import 'p';");
    await symlink(path.join(root, 'real'), path.join(root, 'link'));
    await symlink(path.join(root, 'real/r.js'), path.join(root, 'l.js'));
    expect(await lines('p')).toEqual(['keep/i.js:1', 'real/r.js:1']);
  });
  it('sorts by file then line', async () => {
    await put('z.js', "import 'p';");
    await put('a.js', "\n\nimport 'p';\nimport 'p/x';");
    expect(await lines('p')).toEqual(['a.js:3', 'a.js:4', 'z.js:1']);
  });
  it('caps matches', async () => {
    await put('a.js', "import 'p';\n".repeat(MAX_MATCHES + 50));
    expect((await lines('p')).length).toBe(MAX_MATCHES);
  });
  it('skips files over 1 MiB', async () => {
    await put('big.js', "import 'p';\n" + ' '.repeat(MAX_FILE_BYTES));
    expect(await lines('p')).toEqual([]);
  });
  it('caps file count', async () => {
    await mkdir(path.join(root, 'many'));
    await Promise.all(Array.from({ length: MAX_FILES + 5 }, (_, i) => writeFile(path.join(root, 'many', `f${i}.js`), '')));
    await put('zz.js', "import 'p';");
    expect(await lines('p')).toEqual([]);
  }, 30000);
});

describe('validation', () => {
  it('rejects bad names', async () => {
    for (const n of ['', 'a b', '../x', 'a(b', '@scope', 'A/b', '.hidden', 'x'.repeat(215)]) {
      await expect(findUsages({ path: root, name: n })).rejects.toThrow(/Invalid npm package name/);
    }
  });
  it('rejects missing or non-directory paths', async () => {
    await expect(findUsages({ path: path.join(root, 'nope'), name: 'p' })).rejects.toThrow(/does not exist/);
    await put('f.js', '');
    await expect(findUsages({ path: path.join(root, 'f.js'), name: 'p' })).rejects.toThrow(/not a directory/);
  });
});
