import type { ScanErrorEvent, ScanResultEvent } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';
import { PrescriptionList } from './prescription-list';
import { SafeLink } from './safe-link';
import { StateBadge } from './state-badge';

const fmtDate = (d: Date | null): string => (d ? d.toISOString().slice(0, 10) : 'unknown');

export function IncompleteBadge(): React.ReactElement {
  return (
    <span
      title="Some data sources failed or were skipped for this package, so this verdict may be missing signals."
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold text-amber-200 ring-1 ring-inset ring-amber-700"
    >
      <span aria-hidden="true">⚠</span> Incomplete data
    </span>
  );
}

export function GraveCard({ r }: { r: ScanResultEvent }): React.ReactElement {
  const s = lifecycleStyle(r.verdict.state);
  const { signals: sig, dependency: dep } = r;
  const open = r.verdict.state !== 'ALIVE' && r.verdict.state !== 'DORMANT';
  const npmUrl = `https://www.npmjs.com/package/${dep.name}`;
  return (
    <li className={`grave-rise rounded-lg border border-border border-l-4 bg-panel p-4 ${s.accent}`}>
      <article aria-label={`${dep.name} ${s.label}`}>
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="break-all text-base font-semibold">{dep.name}</h3>
            <p className="text-xs text-dim">
              {dep.resolvedVersion} <span aria-hidden="true">·</span> {dep.kind === 'dev' ? 'dev' : 'prod'} dependency
              <span className="sr-only">,</span> range <code>{dep.range}</code>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!r.complete && <IncompleteBadge />}
            <StateBadge state={r.verdict.state} />
            <span className={`text-sm font-semibold tabular-nums ${s.text}`} title="Health score, 0 (worst) to 100 (best)">
              {r.verdict.score}
              <span className="text-dim">/100</span>
            </span>
          </div>
        </header>
        <p className="mt-3 font-serif italic">“{r.verdict.epitaph}”</p>
        {r.verdict.reasons.length > 0 && (
          <ul className="mt-2 list-disc pl-5 text-sm text-dim">
            {r.verdict.reasons.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        )}
        {r.warnings.length > 0 && (
          <ul className="mt-3 space-y-1 text-xs text-amber-300">
            {r.warnings.map((w, i) => (
              <li key={i}>
                <span aria-hidden="true">⚠ </span>
                <span className="sr-only">Warning: </span>
                {w.message}
              </li>
            ))}
          </ul>
        )}
        <details className="mt-3" open={open}>
          <summary className="cursor-pointer text-sm font-medium">
            Prescriptions ({r.prescriptions.prescriptions.length})
          </summary>
          <div className="mt-2">
            <PrescriptionList result={r.prescriptions} />
          </div>
        </details>
        {(r.verdict.state === 'DEAD' || r.verdict.state === 'ZOMBIE' || r.verdict.state === 'DYING') && (
          <details className="mt-2">
            <summary className="cursor-pointer text-sm font-medium text-spectral-green">Resurrect</summary>
            <div className="mt-2 text-sm">
              <p className="text-dim">With the Revenant power installed in Kiro, send this prompt:</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-black/40 p-2 text-xs" tabIndex={0}>
                <code>{`Resurrect ${dep.name}: migrate off it using the Revenant power, keep the tests green.`}</code>
              </pre>
            </div>
          </details>
        )}
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-medium">Signals and sources</summary>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-dim">Weekly downloads</dt>
            <dd>{sig.weeklyDownloads === null ? 'unknown' : sig.weeklyDownloads.toLocaleString('en-US')}</dd>
            <dt className="text-dim">Last publish</dt>
            <dd>{fmtDate(sig.lastPublishAt)}</dd>
            <dt className="text-dim">Last commit</dt>
            <dd>{fmtDate(sig.lastCommitAt)}</dd>
            <dt className="text-dim">Repository</dt>
            <dd>
              {sig.repoStatus}
              {sig.repoUrl && (
                <>
                  {' '}
                  <SafeLink href={sig.repoUrl}>repo</SafeLink>
                </>
              )}
            </dd>
            <dt className="text-dim">Deprecated</dt>
            <dd className="break-words">{sig.deprecatedMessage ?? 'no'}</dd>
            <dt className="text-dim">Vulnerabilities</dt>
            <dd>
              {sig.vulns.length === 0
                ? 'none known'
                : sig.vulns.map((v) => `${v.id} (${v.severity}, ${v.hasFix ? `fixed in ${v.fixedVersion ?? '?'}` : 'no fix'})`).join('; ')}
            </dd>
            <dt className="text-dim">Sources</dt>
            <dd>
              <SafeLink href={npmUrl}>npm</SafeLink>
              {' · '}
              <SafeLink href={`https://osv.dev/list?q=${encodeURIComponent(dep.name)}&ecosystem=npm`}>OSV</SafeLink>
            </dd>
          </dl>
        </details>
      </article>
    </li>
  );
}

export function ErrorCard({ e }: { e: ScanErrorEvent }): React.ReactElement {
  return (
    <li className="grave-rise rounded-lg border border-dashed border-red-800 bg-panel p-4">
      <article aria-label={`${e.dependency.name} could not be resurrected`}>
        <h3 className="break-all text-base font-semibold">
          <span aria-hidden="true">💀 </span>
          {e.dependency.name}
          {e.dependency.resolvedVersion && <span className="ml-2 text-xs font-normal text-dim">{e.dependency.resolvedVersion}</span>}
        </h3>
        <p className="mt-1 text-sm text-red-300">Could not be resurrected: we failed to read this package, so there is no verdict.</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-dim">Stage</dt>
          <dd>{e.stage}</dd>
          <dt className="text-dim">Code</dt>
          <dd>
            <code>{e.code}</code>
          </dd>
          <dt className="text-dim">Message</dt>
          <dd className="break-words">{e.message}</dd>
          <dt className="text-dim">Retryable</dt>
          <dd>{e.retryable ? 'yes, rescan to try again' : 'no'}</dd>
        </dl>
      </article>
    </li>
  );
}
