'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanEvent, ScanResultEvent } from '@revenant/core';
import { LIFECYCLE_ORDER, lifecycleStyle } from '@/lib/lifecycle-style';
import {
  averageScore,
  errors as errorsOf,
  filterResults,
  liveCounts,
  matchesRiskFilter,
  results as resultsOf,
  sortWorstFirst,
  type RiskFilter,
} from '@/lib/scan-reducer';
import { useScan } from '@/lib/use-scan';
import { BadgeSnippet } from './badge-snippet';
import { CountUp } from './count-up';
import { ErrorCard, GraveCard, PendingPlots } from './grave-card';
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

const FILTER_LABELS: Record<RiskFilter, string> = {
  all: 'All',
  'at-risk': 'At risk',
  stable: 'Stable',
};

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
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('all');
  const [liveStatus, setLiveStatus] = useState('Connecting to the scanner.');
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const loading = state.phase === 'connecting' || state.phase === 'streaming';
  const rs = resultsOf(state);
  const es = errorsOf(state);
  const filteredResults = filterResults(rs, riskFilter);
  const filteredErrors = riskFilter === 'all' ? es : [];
  const plots: ScanEvent[] = loading
    ? state.events.filter((event) => event.type === 'error' ? riskFilter === 'all' : matchesRiskFilter(event, riskFilter))
    : [...sortWorstFirst(filteredResults), ...filteredErrors];
  const counts = liveCounts(state);
  const average = averageScore(rs);
  const base = `/r/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const failedMessage = state.fatal ? state.fatal.message : state.networkError;
  const examined = rs.length + es.length;
  const visibleCount = filteredResults.length + filteredErrors.length;
  const filterCounts: Record<RiskFilter, number> = {
    all: examined,
    'at-risk': filterResults(rs, 'at-risk').length,
    stable: filterResults(rs, 'stable').length,
  };

  useEffect(() => {
    if (state.phase === 'connecting') {
      setLiveStatus('Connecting to the scanner.');
    } else if (state.phase === 'done') {
      setLiveStatus(`Scan complete. ${rs.length} classified and ${es.length} could not be classified.`);
    } else if (state.phase === 'failed') {
      setLiveStatus(`Scan stopped after ${examined} ${examined === 1 ? 'dependency' : 'dependencies'}.`);
    } else if (examined === 0) {
      setLiveStatus('Scanner connected. Waiting for the first dependency.');
    } else if (examined === 1) {
      setLiveStatus('First dependency received.');
    } else if (examined > 0 && examined % 10 === 0) {
      setLiveStatus(`${examined} dependencies examined.`);
    }
  }, [state.phase, examined, rs.length, es.length]);

  const selectGrave = useCallback((result: ScanResultEvent, opener: HTMLButtonElement): void => {
    openerRef.current = opener;
    setSelected(result);
  }, []);

  const selectTableRow = useCallback((result: ScanResultEvent): void => {
    openerRef.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setSelected(result);
  }, []);

  const closeDrawer = useCallback((): void => {
    setSelected(null);
    window.requestAnimationFrame(() => {
      if (openerRef.current?.isConnected) openerRef.current.focus();
      else toolbarRef.current?.focus();
    });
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
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{liveStatus}</p>
      <header className="graveyard-header">
        <div className="graveyard-header__repo">
          <p className="eyebrow">Repository graveyard</p>
          <h1>{owner}/<wbr />{repo}</h1>
          <p className={`graveyard-header__status${loading ? ' is-scanning' : ''}`}>
            {loading && <span className="scan-pulse" aria-hidden="true" />}
            {status}
          </p>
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
                  <CountUp className="graveyard-count__number" value={counts[stateName]} />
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

      <div className="cemetery-toolbar" ref={toolbarRef} tabIndex={-1}>
        <div>
          <p className="eyebrow">Dependency plots</p>
          <h2>{loading ? 'The cemetery is taking shape' : 'The cemetery'}</h2>
        </div>
        <div className="cemetery-controls">
          <div className="cemetery-filter" role="group" aria-label="Filter dependencies by risk">
            {(Object.keys(FILTER_LABELS) as RiskFilter[]).map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={riskFilter === filter}
                className={riskFilter === filter ? 'is-active' : undefined}
                onClick={() => setRiskFilter(filter)}
              >
                <span>{FILTER_LABELS[filter]}</span><strong>{filterCounts[filter]}</strong>
              </button>
            ))}
          </div>
          <nav aria-label="Result view" className="cemetery-view-switcher">
            <Link href={base} aria-current={view === 'cards' ? 'page' : undefined} className={`tab ${view === 'cards' ? 'tab-active' : ''}`}>Graveyard</Link>
            <Link href={`${base}?view=table`} aria-current={view === 'table' ? 'page' : undefined} className={`tab ${view === 'table' ? 'tab-active' : ''}`}>Table</Link>
          </nav>
        </div>
      </div>

      {visibleCount > 0 && (view === 'table' ? (
        <div className="cemetery-table-frame"><GraveyardTable results={filteredResults} errors={filteredErrors} onSelect={selectTableRow} /></div>
      ) : (
        <ul className="cemetery-grid">
          {plots.map((event, index) => event.type === 'result' ? (
            <GraveCard key={`${event.dependency.name}@${event.dependency.resolvedVersion}`} r={event} onSelect={selectGrave} />
          ) : (
            <ErrorCard key={`${event.dependency.name}-${event.stage}-${index}`} e={event} />
          ))}
          {loading && <PendingPlots count={3 - (plots.length % 3)} />}
        </ul>
      ))}

      {loading && examined === 0 && <CemeteryLoading />}
      {state.phase === 'done' && examined === 0 && <CemeteryLoading empty />}
      {examined > 0 && visibleCount === 0 && (
        <section className="filter-empty" aria-live="polite">
          <span aria-hidden="true" className="filter-empty__moon" />
          <p className="eyebrow">No matching plots</p>
          <h3>{riskFilter === 'stable' ? 'No stable dependencies have surfaced' : 'No at-risk dependencies have surfaced'}</h3>
          <p>{loading ? 'The survey is still underway. New evidence will appear here if it matches.' : 'Choose All to inspect every classified dependency and scan error.'}</p>
          <button type="button" className="secondary-button" onClick={() => setRiskFilter('all')}>Show all dependencies</button>
        </section>
      )}

      <div className="result-badge"><BadgeSnippet owner={owner} repo={repo} /></div>
      {selected && <GraveDetailDrawer result={selected} onClose={closeDrawer} />}
    </div>
  );
}
