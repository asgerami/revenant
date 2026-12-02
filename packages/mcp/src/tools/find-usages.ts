/**
 * find_usages: locate files and lines that import or require a package.
 *
 * Read-only. Walks the given directory (no symlinks, no vendored/build dirs),
 * strips comments, and matches static imports, re-exports, require() and
 * dynamic import() of `name` or `name/subpath`. Other packages that merely
 * share a prefix (lodash vs lodash-es) never match.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export interface UsageMatch {
  file: string;
  line: number;
  text: string;
}

export const MAX_FILES = 5000;
export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_MATCHES = 500;

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const EXTENSIONS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte',
]);
const NAME_RE = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;
const MAX_TEXT = 300;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

/** Blank out comments (keeping newlines and string contents) so offsets and lines are preserved. */
export function stripComments(src: string, html = false): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i] as string;
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && d === '*') {
      i += 2; out += '  ';
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      if (i < n) { out += '  '; i += 2; }
    } else if (html && src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      const stop = end === -1 ? n : end + 3;
      for (; i < stop; i++) out += src[i] === '\n' ? '\n' : ' ';
    } else if (c === '"' || c === "'" || c === '`') {
      out += c; i++;
      while (i < n && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < n) { out += src[i]; i++; }
        else if (src[i] === '\n' && c !== '`') break;
        out += src[i]; i++;
      }
      if (i < n && src[i] === c) { out += c; i++; }
    } else {
      out += c; i++;
    }
  }
  return out;
}

export function scanSource(content: string, name: string, html = false): { line: number; text: string }[] {
  const re = new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)(['"\`])${escapeRegExp(name)}(?:\\/[^'"\`\\n]*)?\\1`,
    'g',
  );
  const stripped = stripComments(content, html);
  const lines = content.split('\n');
  const found = new Map<number, string>();
  for (const m of stripped.matchAll(re)) {
    // Locate the specifier quote so multi-line imports report the `from '...'` line.
    const quoteAt = m.index + m[0].indexOf(m[1] as string);
    const line = stripped.slice(0, quoteAt).split('\n').length;
    if (!found.has(line)) found.set(line, (lines[line - 1] ?? '').trim().slice(0, MAX_TEXT));
  }
  return [...found].map(([line, text]) => ({ line, text }));
}

export async function findUsages(input: {
  path: string;
  name: string;
}): Promise<{ matches: UsageMatch[] }> {
  const { name } = input;
  if (typeof name !== 'string' || name.length === 0 || name.length > 214 || !NAME_RE.test(name)) {
    throw new Error(`Invalid npm package name: ${JSON.stringify(name)}`);
  }
  if (typeof input.path !== 'string' || input.path === '') {
    throw new Error('path is required');
  }
  const root = path.resolve(input.path);
  let st;
  try {
    st = await stat(root);
  } catch {
    throw new Error(`Path does not exist: ${root}`);
  }
  if (!st.isDirectory()) throw new Error(`Path is not a directory: ${root}`);

  const matches: UsageMatch[] = [];
  let files = 0;

  async function walk(dir: string): Promise<void> {
    if (files >= MAX_FILES || matches.length >= MAX_MATCHES) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (files >= MAX_FILES || matches.length >= MAX_MATCHES) return;
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(full);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!EXTENSIONS.has(ext)) continue;
        files++;
        try {
          if ((await stat(full)).size > MAX_FILE_BYTES) continue;
          const content = await readFile(full, 'utf8');
          const rel = path.relative(root, full).split(path.sep).join('/');
          for (const hit of scanSource(content, name, ext === '.vue' || ext === '.svelte')) {
            if (matches.length >= MAX_MATCHES) break;
            matches.push({ file: rel, ...hit });
          }
        } catch {
          // unreadable file: skip
        }
      }
    }
  }

  await walk(root);
  matches.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return { matches };
}
