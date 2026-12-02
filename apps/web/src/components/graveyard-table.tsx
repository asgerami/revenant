'use client';

import { useState } from 'react';
import type { ScanErrorEvent, ScanResultEvent } from '@revenant/core';
import { sortResults, type SortDir, type SortKey } from '@/lib/scan-reducer';
import { StateBadge } from './state-badge';
import { IncompleteBadge } from './grave-card';

const COLS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Package' },
  { key: 'state', label: 'State' },
  { key: 'score', label: 'Health' },
  { key: 'downloads', label: 'Downloads/week' },
];

const DEFAULT_DIR: Record<SortKey, SortDir> = { name: 'asc', score: 'asc', state: 'desc', downloads: 'desc' };

export function GraveyardTable({
  results,
  errors,
}: {
  results: readonly ScanResultEvent[];
  errors: readonly ScanErrorEvent[];
}): React.ReactElement {
  const [key, setKey] = useState<SortKey>('state');
  const [dir, setDir] = useState<SortDir>('desc');
  const rows = sortResults(results, key, dir);
  const toggle = (k: SortKey): void => {
    if (k === key) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setKey(k);
      setDir(DEFAULT_DIR[k]);
    }
  };
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Dependencies and their lifecycle state. Use the column buttons to sort.</caption>
        <thead className="bg-panel">
          <tr>
            {COLS.map((c) => (
              <th
                key={c.key}
                scope="col"
                aria-sort={key === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                className="px-3 py-2"
              >
                <button type="button" onClick={() => toggle(c.key)} className="font-semibold">
                  {c.label}
                  <span aria-hidden="true">{key === c.key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                </button>
              </th>
            ))}
            <th scope="col" className="px-3 py-2 font-semibold">
              Epitaph
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.dependency.name}@${r.dependency.resolvedVersion}`} className="border-t border-border align-top">
              <th scope="row" className="break-all px-3 py-2 font-medium">
                {r.dependency.name}
                <span className="block text-xs font-normal text-dim">{r.dependency.resolvedVersion}</span>
              </th>
              <td className="px-3 py-2">
                <StateBadge state={r.verdict.state} />
                {!r.complete && (
                  <span className="mt-1 block">
                    <IncompleteBadge />
                  </span>
                )}
              </td>
              <td className="px-3 py-2 tabular-nums">{r.verdict.score}/100</td>
              <td className="px-3 py-2 tabular-nums">
                {r.signals.weeklyDownloads === null ? 'unknown' : r.signals.weeklyDownloads.toLocaleString('en-US')}
              </td>
              <td className="px-3 py-2">{r.verdict.epitaph}</td>
            </tr>
          ))}
          {errors.map((e, i) => (
            <tr key={`err-${e.dependency.name}-${i}`} className="border-t border-border align-top">
              <th scope="row" className="break-all px-3 py-2 font-medium">
                {e.dependency.name}
              </th>
              <td className="px-3 py-2 text-red-300" colSpan={4}>
                Could not be resurrected ({e.stage}, <code>{e.code}</code>): {e.message}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
