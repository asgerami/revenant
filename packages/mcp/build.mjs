// Bundles revenant-mcp into one ESM file so it installs from npm without @revenant/core
// (which is not published). @revenant/core is inlined from source; its small runtime
// dependencies and the MCP SDK stay external and are declared in package.json.
import { build } from 'esbuild';
import { chmodSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const outfile = resolve(here, 'dist/index.js');

rmSync(resolve(here, 'dist'), { recursive: true, force: true });

await build({
  entryPoints: [resolve(here, 'src/index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: true,
  // Inline core from source instead of its (unpublished) package.
  alias: { '@revenant/core': resolve(here, '../core/src/index.ts') },
  external: ['@modelcontextprotocol/sdk', 'module-replacements', 'semver', 'yaml'],
  logLevel: 'warning',
});

chmodSync(outfile, 0o755);
