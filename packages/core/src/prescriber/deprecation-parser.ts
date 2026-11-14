/**
 * Deprecation message parser.
 *
 * Pure: extracts npm package names that a deprecation notice points to
 * ("Please use `sass` or `sass-embedded` instead", "moved to @npmcli/fs").
 * Never throws; returns the names it can find, possibly none.
 */

import { isValidNpmName } from '../sources/e18e/parser.js';

export const DEPRECATION_PHRASES: readonly string[] = [
  'use',
  'moved to',
  'renamed to',
  'replaced by',
  'superseded by',
  'in favor of',
  'in favour of',
  'switch to',
  'migrate to',
];

export const DEPRECATION_STOPWORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'it', 'its', 'them', 'they',
  'your', 'our', 'their', 'my', 'his', 'her', 'any', 'some', 'another', 'other', 'one',
  'instead', 'native', 'builtin', 'built-in', 'version', 'versions', 'v', 'latest', 'new',
  'newer', 'modern', 'only', 'not', 'no', 'of', 'in', 'on', 'at', 'by', 'for', 'from', 'to',
  'with', 'without', 'and', 'or', 'as', 'is', 'are', 'be', 'if', 'when', 'which', 'what',
  'node', 'nodejs', 'npm', 'yarn', 'pnpm',
]);

export const MAX_MESSAGE_CANDIDATES = 3;

/**
 * Step 1. Multi-word phrases accept any run of whitespace between words.
 * `\b` before the phrase and the required whitespace after it keep
 * `because`, `used`, and `user` from matching.
 */
const PHRASE_PATTERN =
  /\b(?:use|moved\s+to|renamed\s+to|replaced\s+by|superseded\s+by|in\s+favou?r\s+of|switch\s+to|migrate\s+to)\s+/gi;

/** Step 2. Whole-word negation right before the phrase ("do not" ends in "not"). */
const NEGATION_BEFORE = /(?:^|[^a-z0-9'’])(?:not|never|don['’]t|dont)$/i;

/** Step 2. Text after the phrase that starts with a URL. */
const URL_AFTER = [/^[a-z][a-z0-9+.-]*:\/\//i, /^www\./i];

/** Step 5. List separator between names. */
const LIST_SEPARATOR = /^\s*(?:,|or\b|and\b)\s*/i;

const TRAILING_PUNCTUATION = /[.,;:!?)]+$/;
const WRAPPERS = ['`', "'", '"'];

function stripTrailingPunctuation(token: string): string {
  return token.replace(TRAILING_PUNCTUATION, '');
}

function unwrap(token: string): string {
  for (const w of WRAPPERS) {
    if (token.length >= 2 && token.startsWith(w) && token.endsWith(w)) {
      return token.slice(1, -1);
    }
  }
  return token;
}

function stripVersion(token: string): string {
  const at = token.startsWith('@') ? token.indexOf('@', 1) : token.indexOf('@');
  return at === -1 ? token : token.slice(0, at);
}

/**
 * Step 3. Normalizes one raw token. Trailing punctuation is stripped before
 * and after unwrapping so that both "`sass`." and "`sass.`" unwrap.
 */
function normalizeToken(raw: string): string {
  const unwrapped = unwrap(stripTrailingPunctuation(raw));
  return stripVersion(stripTrailingPunctuation(unwrapped));
}

function startsWithUrl(text: string): boolean {
  return URL_AFTER.some((re) => re.test(text));
}

/**
 * Returns the npm package names a deprecation message points to, in order of
 * first appearance, de-duplicated, at most MAX_MESSAGE_CANDIDATES. Excludes
 * `ownName` (case-insensitively), stopwords, and invalid npm names.
 */
export function parseDeprecationMessage(message: string, ownName: string): string[] {
  const own = ownName.toLowerCase();
  const found: string[] = [];
  const seen = new Set<string>();

  const accept = (name: string): void => {
    if (!isValidNpmName(name)) return;
    const lower = name.toLowerCase();
    if (lower === own || DEPRECATION_STOPWORDS.has(lower) || seen.has(name)) return;
    seen.add(name);
    found.push(name);
  };

  const phrase = new RegExp(PHRASE_PATTERN.source, PHRASE_PATTERN.flags);
  let match: RegExpExecArray | null;
  while (found.length < MAX_MESSAGE_CANDIDATES && (match = phrase.exec(message)) !== null) {
    const before = message.slice(0, match.index).trimEnd();
    let rest = message.slice(match.index + match[0].length);
    if (NEGATION_BEFORE.test(before) || startsWithUrl(rest)) continue;

    // Steps 3 to 5: read a token, then follow list separators.
    while (found.length < MAX_MESSAGE_CANDIDATES) {
      const tokenMatch = /^\S+/.exec(rest);
      if (tokenMatch === null) break;
      const raw = tokenMatch[0];
      rest = rest.slice(raw.length);
      if (!startsWithUrl(raw)) accept(normalizeToken(raw));

      // A comma glued to the token ("a, b") is a separator too; it was part
      // of the whitespace-delimited token, so the following text cannot see it.
      const commaInToken = (TRAILING_PUNCTUATION.exec(raw)?.[0] ?? '').includes(',');
      const sep = LIST_SEPARATOR.exec(rest);
      if (sep !== null) {
        rest = rest.slice(sep[0].length);
      } else if (commaInToken) {
        rest = rest.trimStart();
      } else {
        break;
      }
    }
  }

  return found;
}
