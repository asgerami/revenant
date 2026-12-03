import type { LifecycleState } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';

const DISPLAY_ORDER: readonly LifecycleState[] = ['ALIVE', 'DORMANT', 'DYING', 'DEAD', 'ZOMBIE'];

function MiniPlot({ state }: { state: LifecycleState }): React.ReactElement {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

  return (
    <svg className="lifecycle-plot-art" viewBox="0 0 120 92" aria-hidden="true">
      <path d="M8 79c25-7 40 5 56 0 19-6 30 5 48-1" {...common} opacity=".32" />
      {state === 'ALIVE' && <>
        <path d="M60 74V29m0 16-12-9m12 19 13-11" {...common} />
        <path d="M48 36c-8-9-17-4-16 5 7 3 12 2 16-5Zm25 8c7-10 17-5 16 4-7 3-12 2-16-4Z" fill="currentColor" opacity=".38" />
        <path d="M30 56h19v24H30zM33 56l7-9 7 9" {...common} />
        <path d="M40 72c-5-6 0-10 2-14 1 4 5 6 3 10-1 2-2 4-5 4Z" fill="currentColor" />
      </>}
      {state === 'DORMANT' && <>
        <path d="M38 76V39c0-13 10-23 22-23s22 10 22 23v37H38Z" {...common} />
        <path d="M47 50h26M51 59h18" {...common} opacity=".55" />
        <circle cx="30" cy="67" r="4" fill="currentColor" /><circle cx="88" cy="67" r="4" fill="currentColor" />
        <path d="m30 71 4 9m54-9-4 9" {...common} />
      </>}
      {state === 'DYING' && <>
        <path d="M34 76V37c0-14 12-26 26-26s26 12 26 26v39H34Z" {...common} />
        <path d="m61 12-6 24 9 10-8 13 7 17" {...common} />
        <path d="M91 62h13v17H91zM93 62l5-8 5 8" {...common} />
        <path d="M98 62c-4-5 0-8 2-12 0 4 4 6 2 9-1 2-2 3-4 3Z" fill="currentColor" />
      </>}
      {state === 'DEAD' && <>
        <path d="M29 74V34C29 17 43 5 60 5s31 12 31 29v40H29Z" {...common} />
        <path d="M45 43h30M51 53h18M22 75h76M31 82h58" {...common} opacity=".72" />
      </>}
      {state === 'ZOMBIE' && <>
        <path d="M16 76c24-13 64-13 88 0M25 80h70" {...common} strokeDasharray="5 5" />
        <path d="M49 68c-2-17-1-33 5-37 3-2 6 0 6 4v12-23c0-6 8-6 8 0v21-17c0-6 8-5 8 1v20-12c0-5 7-4 7 1v21c0 7-4 12-9 16" {...common} fill="currentColor" fillOpacity=".12" />
        <path d="m21 70 14-6m44 11 16-6m-67 13 13-7" {...common} />
      </>}
    </svg>
  );
}

export function LifecyclePlots(): React.ReactElement {
  return (
    <ul className="lifecycle-plots">
      {DISPLAY_ORDER.map((state) => {
        const style = lifecycleStyle(state);
        return (
          <li key={state} className={`lifecycle-plot lifecycle-plot-${style.token}`}>
            <MiniPlot state={state} />
            <div>
              <p className="lifecycle-plot-label">{style.label}</p>
              <p className="lifecycle-plot-visual">{style.visualName}</p>
              <p className="lifecycle-plot-meaning">{style.meaning}</p>
              {state === 'DORMANT' && <p className="lifecycle-note">Not a problem</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
