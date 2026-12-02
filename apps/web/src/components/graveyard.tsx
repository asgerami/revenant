'use client';

import Link from 'next/link';
import { LIFECYCLE_ORDER, lifecycleStyle } from '@/lib/lifecycle-style';
import { averageScore, errors as errorsOf, liveCounts, results as resultsOf, sortWorstFirst } from '@/lib/scan-reducer';
import { useScan } from '@/lib/use-scan';
import { BadgeSnippet } from './badge-snippet';
import { ErrorCard, GraveCard } from './grave-card';
import { GraveyardTable } from './graveyard-table';

export function Graveyard({
  owner,
  repo,
  view,
}: {
  owner: string;
  repo: string;
  view: 'cards' | 'table';
}): React.ReactElement {
  const { state, retry } = useScan(owner, repo);
  const loading = state.phase === 'connecting' || state.phase === 'streaming';
  const rs = resultsOf(state);
  const es = errorsOf(state);
  const shown = loading ? rs : sortWorstFirst(rs);
  const counts = liveCounts(state);
  const avg = averageScore(rs);
  const base = `/r/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const failedMsg = state.fatal ? state.fatal.message : state.networkError;
  const resolved = rs.length + es.length;
  const plural = resolved === 1 ? 'y' : 'ies';

  const status = loading
    ? `Digging… ${resolved} dependenc${plural} examined so far.`
    : state.phase === 'done'
      ? `Scan complete: ${rs.length} graves, ${es.length} could not be resurrected${
          state.summary ? ` (${state.summary.totalDependencies} dependencies in total)` : ''
        }.`
      : `Scan stopped after ${resolved} dependenc${plural}.`;

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm text-dim">Graveyard of</p>
        <h1 className="break-all text-2xl font-bold sm:text-3xl">
          {owner}/{repo}
        </h1>
        <p role="status" className="mt-1 text-sm text-dim">
          {status}
        </p>
      </header>

      <section aria-label="Summary" className="rounded-lg border border-border bg-panel p-4">
        <ul className="flex flex-wrap gap-2">
          {LIFECYCLE_ORDER.map((st) => {
            const s = lifecycleStyle(st);
            return (
              <li key={st} title={s.meaning} className="rounded-md bg-black/30 px-3 py-2 ring-1 ring-inset ring-border">
                <span aria-hidden="true">{s.icon} </span>
                <span className={`text-xl font-bold tabular-nums ${s.text}`}>{counts[st]}</span>{' '}
                <span className="text-sm text-dim">{s.label}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-sm">
          Average health: <strong className="tabular-nums">{avg === null ? 'n/a' : `${avg}/100`}</strong>
          <span className="text-dim"> (mean of per-package scores{loading ? ', so far' : ''})</span>
        </p>
        {state.summary && !state.summary.complete && (
          <p className="mt-2 text-sm text-amber-300">
            <span aria-hidden="true">⚠ </span>Incomplete data: some sources failed, so this scan may be missing signals.
          </p>
        )}
        {state.summary && state.summary.warnings.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-amber-300">
            {state.summary.warnings.map((w, i) => (
              <li key={i}>
                <span aria-hidden="true">⚠ </span>
                {w.message}
              </li>
            ))}
          </ul>
        )}
        {state.malformedFrames > 0 && (
          <p className="mt-2 text-xs text-amber-300">
            {state.malformedFrames} message{state.malformedFrames === 1 ? '' : 's'} from the scanner could not be read
            and {state.malformedFrames === 1 ? 'was' : 'were'} skipped.
          </p>
        )}
      </section>

      {state.phase === 'failed' && (
        <div role="alert" className="rounded-lg border border-red-800 bg-red-950/50 p-4">
          <p className="font-semibold text-red-200">
            {state.fatal ? 'The scan could not finish' : 'Lost the trail'}
            {state.fatal && (
              <span className="ml-2 font-normal text-red-300">
                (<code>{state.fatal.code}</code>)
              </span>
            )}
          </p>
          <p className="mt-1 text-sm">{failedMsg}</p>
          {resolved > 0 && <p className="mt-1 text-xs text-dim">The graves found before the failure are shown below.</p>}
          <button type="button" onClick={retry} className="btn-primary mt-3">
            Retry scan
          </button>
        </div>
      )}

      <nav aria-label="View" className="flex items-center gap-2">
        <Link
          href={base}
          aria-current={view === 'cards' ? 'page' : undefined}
          className={`tab ${view === 'cards' ? 'tab-active' : ''}`}
        >
          Graveyard
        </Link>
        <Link
          href={`${base}?view=table`}
          aria-current={view === 'table' ? 'page' : undefined}
          className={`tab ${view === 'table' ? 'tab-active' : ''}`}
        >
          Table
        </Link>
      </nav>

      {view === 'table' ? (
        resolved > 0 && <GraveyardTable results={rs} errors={es} />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {shown.map((r) => (
            <GraveCard key={`${r.dependency.name}@${r.dependency.resolvedVersion}`} r={r} />
          ))}
          {es.map((e, i) => (
            <ErrorCard key={`${e.dependency.name}-${i}`} e={e} />
          ))}
        </ul>
      )}

      {loading && resolved === 0 && (
        <p className="fog-pulse text-dim">
          <span aria-hidden="true">🌫️ </span>Fog is rolling in. Reading the manifest…
        </p>
      )}
      {state.phase === 'done' && resolved === 0 && (
        <p className="text-dim">No dependencies were found to examine in this repository.</p>
      )}

      <BadgeSnippet owner={owner} repo={repo} />
    </div>
  );
}
