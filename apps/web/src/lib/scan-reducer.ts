import type { LifecycleState, ScanEvent, ScanResultEvent, ScanErrorEvent, ScanSummary } from '@revenant/core';
import { LIFECYCLE_STYLE } from './lifecycle-style';

export type ScanPhase = 'connecting' | 'streaming' | 'done' | 'failed';

export interface FatalInfo {
  code: string;
  message: string;
}

export interface ScanState {
  phase: ScanPhase;
  /** Events in arrival order. */
  events: ScanEvent[];
  summary: ScanSummary | null;
  fatal: FatalInfo | null;
  /** Transport-level failure (EventSource error before a terminal frame). */
  networkError: string | null;
  /** Frames that failed strict parsing. Counted, never silently dropped. */
  malformedFrames: number;
}

export type ScanAction =
  | { type: 'reset' }
  | { type: 'open' }
  | { type: 'event'; event: ScanEvent }
  | { type: 'summary'; summary: ScanSummary }
  | { type: 'fatal'; fatal: FatalInfo }
  | { type: 'network-error'; message: string }
  | { type: 'malformed' };

export const initialScanState: ScanState = {
  phase: 'connecting',
  events: [],
  summary: null,
  fatal: null,
  networkError: null,
  malformedFrames: 0,
};

const isTerminal = (s: ScanState): boolean => s.phase === 'done' || s.phase === 'failed';

export function scanReducer(state: ScanState, action: ScanAction): ScanState {
  switch (action.type) {
    case 'reset':
      return initialScanState;
    case 'open':
      return isTerminal(state) ? state : { ...state, phase: 'streaming' };
    case 'event':
      if (isTerminal(state)) return state;
      return { ...state, phase: 'streaming', events: [...state.events, action.event] };
    case 'summary':
      if (state.phase === 'failed') return state;
      return { ...state, phase: 'done', summary: action.summary };
    case 'fatal':
      if (state.phase === 'done') return state;
      return { ...state, phase: 'failed', fatal: action.fatal };
    case 'network-error':
      // A transport error after a terminal frame is just the stream closing.
      if (isTerminal(state)) return state;
      return { ...state, phase: 'failed', networkError: action.message };
    case 'malformed':
      return { ...state, malformedFrames: state.malformedFrames + 1 };
  }
}

export const isResult = (e: ScanEvent): e is ScanResultEvent => e.type === 'result';
export const isError = (e: ScanEvent): e is ScanErrorEvent => e.type === 'error';

export function results(state: ScanState): ScanResultEvent[] {
  return state.events.filter(isResult);
}

export function errors(state: ScanState): ScanErrorEvent[] {
  return state.events.filter(isError);
}

export type StateCounts = Record<LifecycleState, number>;

export function emptyCounts(): StateCounts {
  return { ALIVE: 0, DORMANT: 0, DYING: 0, DEAD: 0, ZOMBIE: 0 };
}

/** Live counts from received results (the final summary is authoritative once present). */
export function liveCounts(state: ScanState): StateCounts {
  if (state.summary) return { ...state.summary.stateCounts };
  const counts = emptyCounts();
  for (const e of state.events) if (e.type === 'result') counts[e.verdict.state] += 1;
  return counts;
}

/** Mean verdict score over received results, rounded down; null when there are none. */
export function averageScore(rs: readonly ScanResultEvent[]): number | null {
  if (rs.length === 0) return null;
  return Math.floor(rs.reduce((n, r) => n + r.verdict.score, 0) / rs.length);
}

/** Worst first: state severity desc, then score asc, then name. Does not mutate. */
export function sortWorstFirst(rs: readonly ScanResultEvent[]): ScanResultEvent[] {
  return [...rs].sort(
    (a, b) =>
      LIFECYCLE_STYLE[b.verdict.state].severity - LIFECYCLE_STYLE[a.verdict.state].severity ||
      a.verdict.score - b.verdict.score ||
      a.dependency.name.localeCompare(b.dependency.name)
  );
}

export type RiskFilter = 'all' | 'at-risk' | 'stable';

export function matchesRiskFilter(result: ScanResultEvent, filter: RiskFilter): boolean {
  if (filter === 'all') return true;
  const stable = result.verdict.state === 'ALIVE' || result.verdict.state === 'DORMANT';
  return filter === 'stable' ? stable : !stable;
}

export function filterResults(
  rs: readonly ScanResultEvent[],
  filter: RiskFilter
): ScanResultEvent[] {
  return rs.filter((result) => matchesRiskFilter(result, filter));
}

export type SortKey = 'name' | 'state' | 'score' | 'downloads';
export type SortDir = 'asc' | 'desc';

export function sortResults(
  rs: readonly ScanResultEvent[],
  key: SortKey,
  dir: SortDir
): ScanResultEvent[] {
  const sign = dir === 'asc' ? 1 : -1;
  const cmp = (a: ScanResultEvent, b: ScanResultEvent): number => {
    switch (key) {
      case 'name':
        return a.dependency.name.localeCompare(b.dependency.name);
      case 'state':
        return LIFECYCLE_STYLE[a.verdict.state].severity - LIFECYCLE_STYLE[b.verdict.state].severity;
      case 'score':
        return a.verdict.score - b.verdict.score;
      case 'downloads': {
        const aDownloads = a.signals.weeklyDownloads;
        const bDownloads = b.signals.weeklyDownloads;
        if (aDownloads === null && bDownloads === null) return 0;
        if (aDownloads === null) return 1;
        if (bDownloads === null) return -1;
        return sign * (aDownloads - bDownloads);
      }
    }
  };
  return [...rs].sort((a, b) => {
    const comparison = cmp(a, b);
    const directed = key === 'downloads' ? comparison : sign * comparison;
    return directed || a.dependency.name.localeCompare(b.dependency.name);
  });
}

/** Parses 'owner/repo' or a github.com URL. Returns null if it is not recognisable. */
export function parseRepoInput(raw: string): { owner: string; repo: string } | null {
  let s = raw.trim();
  if (!s) return null;
  s = s.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  s = s.replace(/^git@github\.com:/i, '');
  const parts = s.split(/[/?#]/).filter(Boolean);
  const owner = parts[0];
  const repo = parts[1]?.replace(/\.git$/i, '');
  const ok = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
  const okRepo = /^[A-Za-z0-9._-]{1,100}$/;
  if (!owner || !repo || !ok.test(owner) || !okRepo.test(repo) || repo === '.' || repo === '..') return null;
  return { owner, repo };
}
