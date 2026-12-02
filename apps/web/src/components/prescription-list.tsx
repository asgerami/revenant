import type { Prescription, PrescriptionResult } from '@revenant/core';
import { SafeLink } from './safe-link';
import { StateBadge } from './state-badge';

const KIND_LABEL: Record<Prescription['kind'], string> = {
  upgrade: 'Upgrade',
  removal: 'Remove',
  native: 'Use a built-in',
  snippet: 'Inline a snippet',
  npm: 'Switch package',
  fork: 'No replacement',
};

function Body({ p }: { p: Prescription }): React.ReactElement {
  switch (p.kind) {
    case 'upgrade':
      return (
        <p>
          Upgrade to <code>{p.toVersion}</code>. Fixes {p.fixes.length} advisor{p.fixes.length === 1 ? 'y' : 'ies'}
          {p.fixes.length > 0 ? ` (${p.fixes.join(', ')})` : ''}
          {p.unfixed.length > 0 ? `; still unfixed: ${p.unfixed.join(', ')}` : ''}.
        </p>
      );
    case 'removal':
      return (
        <p>
          {p.description} <SafeLink href={p.docsUrl}>Docs</SafeLink>
        </p>
      );
    case 'native':
      return (
        <p>
          Use <code>{p.api}</code>. {p.description ?? ''}{' '}
          {p.engines.length > 0 && (
            <span className="text-dim">
              Needs {p.engines.map((e) => `${e.engine}${e.minVersion ? ` ≥ ${e.minVersion}` : ''}${e.maxVersion ? ` ≤ ${e.maxVersion}` : ''}`).join(', ')}.{' '}
            </span>
          )}
          <SafeLink href={p.docsUrl}>Docs</SafeLink>
        </p>
      );
    case 'snippet':
      return (
        <div>
          <p>
            {p.description} <SafeLink href={p.docsUrl}>Docs</SafeLink>
          </p>
          {p.example && (
            <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-black/40 p-3 text-xs">
              <code>{p.example}</code>
            </pre>
          )}
        </div>
      );
    case 'npm':
      return (
        <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <code>
              {p.packageName}@{p.version}
            </code>
            <StateBadge state={p.verdict.state} />
            <span className="text-dim">health {p.verdict.score}/100</span>
            {p.weeklyDownloads !== null && (
              <span className="text-dim">{p.weeklyDownloads.toLocaleString('en-US')} downloads/week</span>
            )}
          </p>
          <p>
            <SafeLink href={p.docsUrl}>Docs</SafeLink>
          </p>
        </div>
      );
    case 'fork':
      return <p>{p.message}.</p>;
  }
}

export function PrescriptionList({ result }: { result: PrescriptionResult }): React.ReactElement {
  const { prescriptions, rejected, complete } = result;
  return (
    <div className="space-y-3">
      {prescriptions.length === 0 && <p className="text-dim">No prescriptions.</p>}
      <ul className="space-y-3">
        {prescriptions.map((p, i) => (
          <li key={i} className="rounded-md border border-border bg-black/20 p-3 text-sm">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-dim">{KIND_LABEL[p.kind]}</p>
            <Body p={p} />
            <p className="mt-2 text-xs text-dim">Why: {p.reason}</p>
          </li>
        ))}
      </ul>
      {rejected.length > 0 && (
        <div className="text-xs text-dim">
          <p className="font-semibold">Candidates we ruled out</p>
          <ul className="list-disc pl-5">
            {rejected.map((r, i) => (
              <li key={i}>
                <code>{r.packageName}</code> ({r.reason}): {r.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!complete && (
        <p className="text-xs text-amber-300">Replacement lookup was incomplete, so this list may be missing options.</p>
      )}
    </div>
  );
}
