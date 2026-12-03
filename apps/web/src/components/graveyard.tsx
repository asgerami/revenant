'use client';

import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import type { ScanEvent, ScanResultEvent } from '@revenant/core';
import { LIFECYCLE_ORDER, lifecycleStyle } from '@/lib/lifecycle-style';
import { averageScore, errors as errorsOf, liveCounts, results as resultsOf, sortWorstFirst } from '@/lib/scan-reducer';
import { useScan } from '@/lib/use-scan';
import { BadgeSnippet } from './badge-snippet';
import { ErrorCard, GraveCard } from './grave-card';
import { GraveyardTable } from './graveyard-table';
import { CemeteryLoading } from './graveyard/cemetery-loading';
import { GraveDetailDrawer } from './graveyard/grave-detail-drawer';
import { HealthOrbit } from './graveyard/health-orbit';

const COUNT_EXPLANATION = {
  ZOMBIE: 'Dead, still heavily used',
  DEAD: 'Deprecated, archived, or gone',
  DYING: 'Stale with known risk',
  DORMANT: 'Stable; not a problem',
  ALIVE: 'Actively maintained',
} as const;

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
  const [selected, setSelected] = useState<ScanResultEvent | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const loading = state.phase === 'connecting' || state.phase === 'streaming';
  const rs = resultsOf(state);
  const es = errorsOf(state);
  const plots: ScanEvent[] = loading ? state.events : [...sortWorstFirst(rs), ...es];
  const counts = liveCounts(state);
  const average = averageScore(rs);
  const base = `/r/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const failedMessage = state.fatal ? state.fatal.message : state.networkError;
  const examined = rs.length + es.length;

  const selectGrave = useCallback((result: ScanResultEvent, opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setSelected(result);
  }, []);

  const closeDrawer = useCallback((): void => {
    setSelected(null);
    window.requestAnimationFrame(() => openerRef.current?.focus());
  }, []);

  const status = loading
    ? `${examined} examined. ${examined === 0 ? 'Reading the manifest and waiting for the first result.' : 'New plots appear as evidence resolves.'}`
    : state.phase === 'done'
      ? `Scan complete: ${rs.length} classified, ${es.length} could not classify${
          state.summary ? `, ${state.summary.totalDependencies} dependencies total` : ''
        }.`
      : `Scan stopped after ${examined} ${examined === 1 ? 'dependency' : 'dependencies'} examined.`;

  return (
    <div className="result-experience">
      <header className="graveyard-header">
        <div className="graveyard-header__repo">
          <p className="eyebrow">Repository graveyard</p>
          <h1>{owner}/<wbr />{repo}</h1>
          <p role="status" className="graveyard-header__status">{status}</p>
        </div>
        <section className="graveyard-health" aria-labelledby="graveyard-health-heading">
          <div className="graveyard-health__score">
            <HealthOrbit score={average} />
            <div>
              <p className="eyebrow">Current mean score</p>
              <h2 id="graveyard-health-heading">Graveyard health</h2>
              <p>{loading ? 'Mean of classified packages so far.' : 'Mean of all successfully classified packages.'}</p>
            </div>
          </div>
          <ul className="graveyard-counts">
            {LIFECYCLE_ORDER.map((stateName) => {
              const style = lifecycleStyle(stateName);
              return (
                <li key={stateName} className={`graveyard-count graveyard-count--${style.token}`}>
                  <span className="graveyard-count__number">{counts[stateName]}</span>
                  <span className="graveyard-count__copy"><strong>{style.label}</strong><small>{COUNT_EXPLANATION[stateName]}</small></span>
                </li>
              );
            })}
          </ul>
        </section>

        {(state.summary && !state.summary.complete) || state.summary?.warnings.length || state.malformedFrames > 0 ? (
          <section className="scan-notices" aria-label="Scan warnings">
            {state.summary && !state.summary.complete && <p><strong>Incomplete scan.</strong> Some source signals are unavailable.</p>}
            {state.summary?.warnings.map((warning, index) => (
              <p key={`${warning.code}-${index}`}><code>{warning.code}</code>{warning.source ? ` · ${warning.source}` : ''}: {warning.message}</p>
            ))}
            {state.malformedFrames > 0 && (
              <p>{state.malformedFrames} scanner {state.malformedFrames === 1 ? 'message was' : 'messages were'} malformed and skipped.</p>
            )}
          </section>
        ) : null}
      </header>

      {state.phase === 'failed' && (
        <section role="alert" className="scan-failure">
          <div>
            <p className="eyebrow">The survey stopped</p>
            <h2>{state.fatal ? 'The scan could not finish' : 'Lost the trail'}</h2>
            {state.fatal && <p>Failure code: <code>{state.fatal.code}</code></p>}
            <p>{failedMessage}</p>
            {examined > 0 && <p>The plots found before the failure remain below.</p>}
          </div>
          <button type="button" onClick={retry} className="btn-primary">Retry scan</button>
        </section>
      )}

      <div className="cemetery-toolbar">
        <div>
          <p className="eyebrow">Dependency plots</p>
          <h2>{loading ? 'The cemetery is taking shape' : 'The cemetery'}</h2>
        </div>
        <nav aria-label="Result view" className="cemetery-view-switcher">
          <Link href={base} aria-current={view === 'cards' ? 'page' : undefined} className={`tab ${view === 'cards' ? 'tab-active' : ''}`}>
            Graveyard
          </Link>
          <Link href={`${base}?view=table`} aria-current={view === 'table' ? 'page' : undefined} className={`tab ${view === 'table' ? 'tab-active' : ''}`}>
            Table
          </Link>
        </nav>
      </div>

      {view === 'table' ? (
        examined > 0 && <div className="cemetery-table-frame"><GraveyardTable results={rs} errors={es} /></div>
      ) : (
        examined > 0 && (
          <ul className="cemetery-grid">
            {plots.map((event, index) => event.type === 'result' ? (
              <GraveCard key={`${event.dependency.name}@${event.dependency.resolvedVersion}`} r={event} onSelect={selectGrave} />
            ) : (
              <ErrorCard key={`${event.dependency.name}-${event.stage}-${index}`} e={event} />
            ))}
          </ul>
        )
      )}

      {loading && examined === 0 && <CemeteryLoading />}
      {state.phase === 'done' && examined === 0 && <CemeteryLoading empty />}

      <div className="result-badge"><BadgeSnippet owner={owner} repo={repo} /></div>

      {selected && <GraveDetailDrawer result={selected} onClose={closeDrawer} />}
    </div>
  );
}
