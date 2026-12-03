import type { ScanErrorEvent, ScanResultEvent } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';
import { GraveVisual } from './graveyard/grave-visual';
import { StateBadge } from './state-badge';

export function IncompleteBadge(): React.ReactElement {
  return (
    <span className="incomplete-badge" aria-label="Incomplete data: some source evidence is unavailable">
      <span aria-hidden="true">!</span> Incomplete
    </span>
  );
}

export function GraveCard({
  r,
  onSelect,
}: {
  r: ScanResultEvent;
  onSelect?: (result: ScanResultEvent, opener: HTMLButtonElement) => void;
}): React.ReactElement {
  const style = lifecycleStyle(r.verdict.state);
  const { dependency: dependency, signals } = r;

  return (
    <li className={`grave-plot grave-plot--${style.token}`}>
      <button
        type="button"
        className="grave-plot__button"
        onClick={(event) => onSelect?.(r, event.currentTarget)}
        aria-label={`Open evidence for ${dependency.name}, ${style.label}, health ${r.verdict.score} out of 100`}
      >
        <div className="grave-plot__ground">
          <GraveVisual state={r.verdict.state} seed={dependency.name} />
          <span className="grave-plot__inspect" aria-hidden="true">Inspect evidence</span>
        </div>
        <div className="grave-plot__content">
          <div className="grave-plot__heading">
            <div>
              <h3>{dependency.name}</h3>
              <p><code>{dependency.resolvedVersion}</code> · {dependency.kind === 'dev' ? 'dev' : 'prod'}</p>
            </div>
            <span className="grave-plot__score">
              <strong>{r.verdict.score}</strong><span>/100 health</span>
            </span>
          </div>
          <div className="grave-plot__status">
            <StateBadge state={r.verdict.state} />
            {!r.complete && <IncompleteBadge />}
          </div>
          <p className="grave-plot__epitaph">“{r.verdict.epitaph}”</p>
          <div className="grave-plot__facts" aria-hidden="true">
            <span>{signals.weeklyDownloads === null ? 'Downloads unknown' : `${signals.weeklyDownloads.toLocaleString('en-US')} / week`}</span>
            <span>{signals.vulns.length} known {signals.vulns.length === 1 ? 'vulnerability' : 'vulnerabilities'}</span>
          </div>
        </div>
      </button>
    </li>
  );
}

/** Unfilled plots shown while the scan streams, marking where the next graves will rise. */
export function PendingPlots({ count }: { count: number }): React.ReactElement {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="grave-plot grave-plot--pending" aria-hidden="true">
          <div className="pending-plot__ground">
            <span className="pending-plot__stone" />
            <span className="pending-plot__shimmer" />
          </div>
          <div className="pending-plot__content">
            <span className="pending-plot__line pending-plot__line--title" />
            <span className="pending-plot__line pending-plot__line--meta" />
            <span className="pending-plot__line pending-plot__line--badge" />
          </div>
        </li>
      ))}
    </>
  );
}

export function ErrorCard({ e }: { e: ScanErrorEvent }): React.ReactElement {
  return (
    <li className="grave-plot grave-plot--error">
      <article className="broken-plot" aria-label={`${e.dependency.name} could not be classified`}>
        <svg className="broken-plot__visual" viewBox="0 0 320 150" aria-hidden="true" focusable="false">
          <path className="broken-plot__ground" d="M0 113c67-17 102 7 157-2 67-11 103-4 163 8v31H0Z" />
          <path className="broken-plot__marker" d="M109 115V53l22-21 20 20 20-24 27 25v62Z" />
          <path className="broken-plot__crack" d="m154 39-15 28 18 13-13 35m14-36 25-13" />
          <path className="broken-plot__tape" d="m91 81 132 22m-125 11 115-48" />
        </svg>
        <div className="broken-plot__content">
          <p className="eyebrow">Unmarked plot</p>
          <h3>{e.dependency.name}</h3>
          {e.dependency.resolvedVersion && <p><code>{e.dependency.resolvedVersion}</code></p>}
          <strong>Could not classify</strong>
          <dl>
            <div><dt>Stage</dt><dd>{e.stage}</dd></div>
            <div><dt>Code</dt><dd><code>{e.code}</code></dd></div>
          </dl>
          <p>{e.message}</p>
          <span>{e.retryable ? 'Retryable on a new scan' : 'Not marked retryable'}</span>
        </div>
      </article>
    </li>
  );
}
