'use client';

import { useState } from 'react';
import type { ScanErrorEvent, ScanResultEvent } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';
import { sortResults, type SortDir, type SortKey } from '@/lib/scan-reducer';
import { IncompleteBadge } from './grave-card';
import { StateBadge } from './state-badge';

const COLS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Package' },
  { key: 'state', label: 'State' },
  { key: 'score', label: 'Health' },
  { key: 'downloads', label: 'Downloads' },
];

const DEFAULT_DIR: Record<SortKey, SortDir> = {
  name: 'asc',
  score: 'asc',
  state: 'desc',
  downloads: 'desc',
};

const formatDownloads = (downloads: number | null): string =>
  downloads === null ? 'Unknown' : downloads.toLocaleString('en-US');

const lastActivity = (result: ScanResultEvent): Date | null => {
  const candidates = [result.signals.lastCommitAt, result.signals.lastPublishAt].filter(
    (date): date is Date => date instanceof Date
  );
  return candidates.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
};

const formatDate = (date: Date | null): string =>
  date ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(date) : 'Unknown';

function HealthMeter({ score }: { score: number }): React.ReactElement {
  return (
    <div className="table-health" aria-label={`${score} out of 100 health`}>
      <strong>{score}</strong><span aria-hidden="true">/100</span>
      <span className="table-health__track" aria-hidden="true"><span style={{ width: `${score}%` }} /></span>
    </div>
  );
}

function EvidenceButton({ result, onSelect }: { result: ScanResultEvent; onSelect: (result: ScanResultEvent) => void }): React.ReactElement {
  return (
    <button type="button" className="evidence-button" onClick={() => onSelect(result)}>
      View evidence
    </button>
  );
}

export function GraveyardTable({
  results,
  errors,
  onSelect,
}: {
  results: readonly ScanResultEvent[];
  errors: readonly ScanErrorEvent[];
  onSelect: (result: ScanResultEvent) => void;
}): React.ReactElement {
  const [key, setKey] = useState<SortKey>('state');
  const [dir, setDir] = useState<SortDir>('desc');
  const rows = sortResults(results, key, dir);

  const toggle = (nextKey: SortKey): void => {
    if (nextKey === key) setDir((current) => current === 'asc' ? 'desc' : 'asc');
    else {
      setKey(nextKey);
      setDir(DEFAULT_DIR[nextKey]);
    }
  };

  const currentSort = `${COLS.find((column) => column.key === key)?.label ?? key}, ${dir === 'asc' ? 'ascending' : 'descending'}`;

  return (
    <div className="dependency-table-surface">
      <p className="sr-only" role="status">Sorted by {currentSort}.</p>
      <div className="dependency-table-desktop">
        <table className="dependency-table">
          <caption className="sr-only">Dependencies and lifecycle evidence. Sort with the buttons in the column headings.</caption>
          <thead>
            <tr>
              {COLS.map((column) => (
                <th key={column.key} scope="col" aria-sort={key === column.key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => toggle(column.key)}>
                    {column.label}
                    <span className="sort-mark" aria-hidden="true">{key === column.key ? (dir === 'asc' ? '↑' : '↓') : '↕'}</span>
                  </button>
                </th>
              ))}
              <th scope="col">Last activity</th>
              <th scope="col">Epitaph</th>
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((result) => {
              const token = lifecycleStyle(result.verdict.state).token;
              return (
                <tr key={`${result.dependency.name}@${result.dependency.resolvedVersion}`} className={`dependency-row dependency-row--${token}`}>
                  <th scope="row">
                    <span className="dependency-row__package">{result.dependency.name}</span>
                    <span className="dependency-row__meta">{result.dependency.resolvedVersion} · {result.dependency.kind === 'dev' ? 'Development' : 'Production'}</span>
                  </th>
                  <td><StateBadge state={result.verdict.state} />{!result.complete && <IncompleteBadge />}</td>
                  <td><HealthMeter score={result.verdict.score} /></td>
                  <td className="dependency-row__number">{formatDownloads(result.signals.weeklyDownloads)}</td>
                  <td>{formatDate(lastActivity(result))}</td>
                  <td className="dependency-row__epitaph">“{result.verdict.epitaph}”</td>
                  <td><EvidenceButton result={result} onSelect={onSelect} /></td>
                </tr>
              );
            })}
            {errors.map((error, index) => (
              <tr key={`err-${error.dependency.name}-${index}`} className="dependency-row dependency-row--error">
                <th scope="row"><span className="dependency-row__package">{error.dependency.name}</span></th>
                <td colSpan={6}>
                  <strong>Could not classify.</strong> {error.message} <span className="dependency-row__meta">{error.stage} · {error.code}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="dependency-mobile" aria-label={`Dependencies, sorted by ${currentSort}`}>
        <div className="mobile-sort" aria-label="Sort dependencies">
          {COLS.map((column) => (
            <button key={column.key} type="button" aria-pressed={key === column.key} onClick={() => toggle(column.key)}>
              {column.label}<span aria-hidden="true">{key === column.key ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}</span>
            </button>
          ))}
        </div>
        <ul className="dependency-mobile-list">
          {rows.map((result) => {
            const token = lifecycleStyle(result.verdict.state).token;
            return (
              <li key={`${result.dependency.name}@${result.dependency.resolvedVersion}`} className={`dependency-mobile-card dependency-mobile-card--${token}`}>
                <div className="dependency-mobile-card__heading">
                  <div><strong>{result.dependency.name}</strong><span>{result.dependency.resolvedVersion} · {result.dependency.kind === 'dev' ? 'Development' : 'Production'}</span></div>
                  <StateBadge state={result.verdict.state} />
                </div>
                <dl>
                  <div><dt>Health</dt><dd>{result.verdict.score}/100</dd></div>
                  <div><dt>Downloads</dt><dd>{formatDownloads(result.signals.weeklyDownloads)}</dd></div>
                </dl>
                <p>“{result.verdict.epitaph}”</p>
                {!result.complete && <IncompleteBadge />}
                <EvidenceButton result={result} onSelect={onSelect} />
              </li>
            );
          })}
          {errors.map((error, index) => (
            <li key={`err-${error.dependency.name}-${index}`} className="dependency-mobile-card dependency-mobile-card--error">
              <strong>{error.dependency.name}</strong>
              <p><b>Could not classify.</b> {error.message}</p>
              <span>{error.stage} · {error.code}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
