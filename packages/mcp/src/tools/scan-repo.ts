import {
  scanRepository,
  serializeScanEvent,
  serializeScanSummary,
  type ScanEventWire,
  type ScanInput,
  type ScanOptions,
  type ScanRepositoryOptions,
  type LifecycleState,
} from '@revenant/core';
import { ToolInputError, asRecord, requireDirectory } from './common.js';

export interface ScanRepoDeps {
  scan?: typeof scanRepository;
  /** Read once at the server boundary; never exposed in output. */
  githubToken?: string;
  scanOptions?: ScanOptions;
}

const ORDER: Record<LifecycleState, number> = { ZOMBIE: 0, DEAD: 1, DYING: 2, DORMANT: 3, ALIVE: 4 };

export async function scanRepoTool(args: unknown, deps: ScanRepoDeps = {}) {
  const a = asRecord(args);
  const hasPath = a['path'] !== undefined;
  const hasRepo = a['repo'] !== undefined;
  if (hasPath === hasRepo) throw new ToolInputError('Provide exactly one of path or repo');
  let input: ScanInput;
  if (hasPath) {
    input = { type: 'local', path: await requireDirectory(a['path']) };
  } else {
    const repo = a['repo'];
    if (typeof repo !== 'string' || repo.trim() === '' || repo.length > 300) {
      throw new ToolInputError('repo must be an owner/name string or a github.com URL');
    }
    input = { type: 'github', repo: repo.trim() };
  }
  const options: ScanRepositoryOptions = { ...deps.scanOptions };
  if (deps.githubToken) options.githubToken = deps.githubToken;

  const gen = (deps.scan ?? scanRepository)(input, options);
  const results: Extract<ScanEventWire, { type: 'result' }>[] = [];
  const errors: Extract<ScanEventWire, { type: 'error' }>[] = [];
  let r = await gen.next();
  while (!r.done) {
    const wire = serializeScanEvent(r.value);
    if (wire.type === 'result') results.push(wire);
    else errors.push(wire);
    r = await gen.next();
  }
  const summary = serializeScanSummary(r.value);
  results.sort(
    (x, y) =>
      ORDER[x.verdict.state] - ORDER[y.verdict.state] ||
      y.verdict.score - x.verdict.score ||
      x.dependency.name.localeCompare(y.dependency.name)
  );
  return {
    results: results.map((e) => ({
      dependency: e.dependency,
      verdict: e.verdict,
      prescriptions: e.prescriptions,
    })),
    errors: errors.map((e) => ({
      dependency: e.dependency,
      stage: e.stage,
      code: e.code,
      message: e.message,
      retryable: e.retryable,
    })),
    summary,
    warnings: summary.warnings,
  };
}
