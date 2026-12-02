'use client';

import { useCallback, useEffect, useReducer, useState } from 'react';
import { parseScanEvent, parseScanSummary } from '@revenant/core/wire';
import { initialScanState, scanReducer, type ScanState } from './scan-reducer';

const asData = (e: Event): string | null =>
  e instanceof MessageEvent && typeof e.data === 'string' ? e.data : null;

function parseJson(raw: string): unknown {
  return JSON.parse(raw) as unknown;
}

/** Subscribes to GET /api/scan/{owner}/{repo} and folds frames into ScanState. */
export function useScan(owner: string, repo: string): { state: ScanState; retry: () => void } {
  const [state, dispatch] = useReducer(scanReducer, initialScanState);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    dispatch({ type: 'reset' });
    const es = new EventSource(`/api/scan/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);

    const onEvent = (e: Event): void => {
      const raw = asData(e);
      if (raw === null) return;
      try {
        dispatch({ type: 'event', event: parseScanEvent(parseJson(raw)) });
      } catch {
        dispatch({ type: 'malformed' });
      }
    };

    es.addEventListener('open', () => dispatch({ type: 'open' }));
    es.addEventListener('result', onEvent);
    es.addEventListener('summary', (e) => {
      const raw = asData(e);
      if (raw === null) return;
      try {
        dispatch({ type: 'summary', summary: parseScanSummary(parseJson(raw)) });
      } catch {
        dispatch({ type: 'malformed' });
      }
      es.close();
    });
    es.addEventListener('fatal', (e) => {
      const raw = asData(e);
      let fatal = { code: 'unknown', message: 'The scan failed.' };
      if (raw !== null) {
        try {
          const o = parseJson(raw) as { code?: unknown; message?: unknown };
          fatal = {
            code: typeof o.code === 'string' ? o.code : fatal.code,
            message: typeof o.message === 'string' ? o.message : fatal.message,
          };
        } catch {
          dispatch({ type: 'malformed' });
        }
      }
      dispatch({ type: 'fatal', fatal });
      es.close();
    });
    // `error` is both the SSE frame name for a failed dependency (a MessageEvent
    // with data) and the browser's transport failure event (a plain Event).
    es.addEventListener('error', (e) => {
      if (asData(e) !== null) {
        onEvent(e);
        return;
      }
      es.close();
      dispatch({
        type: 'network-error',
        message: 'The connection to the scanner was lost before the scan finished.',
      });
    });

    return () => es.close();
  }, [owner, repo, attempt]);

  return { state, retry };
}
