/**
 * e18e module-replacements loader.
 *
 * The manifests ship inside the installed `module-replacements` package, so
 * loading makes no network call. The parsed index is built on first use and
 * memoized for the life of the process.
 */

import {
  microUtilsReplacements,
  nativeReplacements,
  preferredReplacements,
} from 'module-replacements';
import { buildE18eIndex, type E18eIndex } from './parser.js';

let cachedIndex: E18eIndex | null = null;

/** Builds the index from the installed module-replacements manifests on first call; memoized. */
export function loadE18eIndex(): E18eIndex {
  if (cachedIndex === null) {
    cachedIndex = buildE18eIndex({
      preferred: preferredReplacements,
      native: nativeReplacements,
      microUtilities: microUtilsReplacements,
    });
  }
  return cachedIndex;
}
