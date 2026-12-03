import type { Prescription, PrescriptionResult } from '@revenant/core';
import { SafeLink } from './safe-link';
import { StateBadge } from './state-badge';

const KIND_META: Record<Prescription['kind'], { label: string; mark: string }> = {
  upgrade: { label: 'Upgrade', mark: '↑' },
  removal: { label: 'Remove', mark: '−' },
  native: { label: 'Use a built-in', mark: '{}' },
  snippet: { label: 'Inline a snippet', mark: '</>' },
  npm: { label: 'Switch package', mark: 'npm' },
  fork: { label: 'Maintain a fork', mark: 'Y' },
};

function PrescriptionBody({ prescription }: { prescription: Prescription }): React.ReactElement {
  switch (prescription.kind) {
    case 'upgrade':
      return (
        <p>
          Upgrade to <code>{prescription.toVersion}</code>. Fixes{' '}
          {prescription.fixes.length === 0 ? 'no listed advisories' : prescription.fixes.join(', ')}.
          {prescription.unfixed.length > 0 && <> Still unfixed: {prescription.unfixed.join(', ')}.</>}
        </p>
      );
    case 'removal':
      return <p>{prescription.description} <SafeLink href={prescription.docsUrl}>Documentation</SafeLink></p>;
    case 'native':
      return (
        <div>
          <p>Use <code>{prescription.api}</code>. {prescription.description ?? ''} <SafeLink href={prescription.docsUrl}>Documentation</SafeLink></p>
          {prescription.engines.length > 0 && (
            <p className="prescription-card__meta">
              Runtime support: {prescription.engines.map((engine) =>
                `${engine.engine}${engine.minVersion ? ` ≥ ${engine.minVersion}` : ''}${engine.maxVersion ? ` ≤ ${engine.maxVersion}` : ''}`
              ).join(', ')}
            </p>
          )}
        </div>
      );
    case 'snippet':
      return (
        <div>
          <p>{prescription.description} <SafeLink href={prescription.docsUrl}>Documentation</SafeLink></p>
          {prescription.example && <pre className="prescription-snippet" tabIndex={0}><code>{prescription.example}</code></pre>}
        </div>
      );
    case 'npm':
      return (
        <div>
          <div className="prescription-candidate">
            <code>{prescription.packageName}@{prescription.version}</code>
            <StateBadge state={prescription.verdict.state} />
          </div>
          <p className="prescription-card__meta">
            Candidate health {prescription.verdict.score}/100 ·{' '}
            {prescription.weeklyDownloads === null
              ? 'weekly downloads unknown'
              : `${prescription.weeklyDownloads.toLocaleString('en-US')} weekly downloads`}
          </p>
          <SafeLink href={prescription.docsUrl}>Package documentation</SafeLink>
        </div>
      );
    case 'fork':
      return <p>{prescription.message}. A maintained replacement was not available.</p>;
  }
}

export function PrescriptionList({ result }: { result: PrescriptionResult }): React.ReactElement {
  const { prescriptions, rejected, complete } = result;
  return (
    <div className="prescription-list">
      {prescriptions.length === 0 && <p className="prescription-empty">No migration prescription is needed or available.</p>}
      {prescriptions.length > 0 && (
        <ol>
          {prescriptions.map((prescription, index) => {
            const meta = KIND_META[prescription.kind];
            return (
              <li key={`${prescription.kind}-${index}`} className="prescription-card">
                <div className="prescription-card__rank" aria-label={`Rank ${index + 1}`}>{index + 1}</div>
                <div className="prescription-card__body">
                  <div className="prescription-card__heading">
                    <span className="prescription-card__mark" aria-hidden="true">{meta.mark}</span>
                    <h4>{meta.label}</h4>
                    <span>{prescription.source}</span>
                  </div>
                  <PrescriptionBody prescription={prescription} />
                  <p className="prescription-card__reason"><strong>Why:</strong> {prescription.reason}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {rejected.length > 0 && (
        <details className="rejected-candidates">
          <summary>Rejected candidates ({rejected.length})</summary>
          <ul>
            {rejected.map((candidate, index) => (
              <li key={`${candidate.packageName}-${index}`}>
                <code>{candidate.packageName}</code>
                <span>{candidate.reason} · {candidate.source}</span>
                <p>{candidate.detail}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!complete && (
        <p className="prescription-incomplete">Replacement lookup was incomplete. Other migration paths may exist.</p>
      )}
    </div>
  );
}
