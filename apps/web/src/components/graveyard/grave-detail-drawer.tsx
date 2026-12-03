'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanResultEvent } from '@revenant/core';
import { lifecycleStyle } from '@/lib/lifecycle-style';
import { prefersReducedMotion } from '@/lib/motion';
import { CountUp } from '../count-up';
import { PrescriptionList } from '../prescription-list';
import { SafeLink } from '../safe-link';
import { StateBadge } from '../state-badge';
import { GraveVisual } from './grave-visual';

const packagePath = (name: string): string => name.split('/').map(encodeURIComponent).join('/');
const fmtDate = (date: Date | null): string => date?.toISOString().slice(0, 10) ?? 'Unknown';
const fmtDateTime = (date: Date): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(date) + ' UTC';

export const resurrectionPrompt = (packageName: string): string =>
  `Resurrect ${packageName}: migrate off it using the Revenant power, keep the tests green.`;

export function GraveDetailDrawer({ result, onClose }: { result: ScanResultEvent; onClose: () => void }): React.ReactElement {
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const [closing, setClosing] = useState(false);
  const closedRef = useRef(false);
  const { dependency: dep, signals, verdict } = result;

  // Exit the way it entered, faster than the entrance. onClose runs once, after the
  // exit animation ends, or after a short fallback if no animationend arrives.
  const finishClose = useCallback((): void => {
    if (closedRef.current) return;
    closedRef.current = true;
    onClose();
  }, [onClose]);

  const requestClose = useCallback((): void => {
    if (prefersReducedMotion()) {
      finishClose();
      return;
    }
    setClosing(true);
  }, [finishClose]);

  useEffect(() => {
    if (!closing) return;
    const fallback = window.setTimeout(finishClose, 260);
    return () => window.clearTimeout(fallback);
  }, [closing, finishClose]);

  const style = lifecycleStyle(verdict.state);
  const canResurrect = verdict.state === 'DYING' || verdict.state === 'DEAD' || verdict.state === 'ZOMBIE';
  const npmUrl = `https://www.npmjs.com/package/${packagePath(dep.name)}`;
  const osvQueryUrl = `https://osv.dev/list?q=${encodeURIComponent(dep.name)}&ecosystem=npm`;
  const headingId = `grave-detail-${dep.name.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [requestClose]);

  const copyPrompt = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(resurrectionPrompt(dep.name));
      setCopyStatus('Prompt copied. Paste it into Kiro.');
    } catch {
      setCopyStatus('Copy failed. Select the prompt and copy it manually.');
    }
  };

  return (
    <div className={`grave-drawer-layer${closing ? ' is-closing' : ''}`}>
      <button className="grave-drawer-backdrop" type="button" aria-label="Close dependency details" onClick={requestClose} />
      <section
        ref={drawerRef}
        className={`grave-drawer grave-drawer--${style.token}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onAnimationEnd={(event) => {
          if (closing && event.target === event.currentTarget) finishClose();
        }}
      >
        <header className="grave-drawer__header">
          <div>
            <p className="eyebrow">Dependency evidence</p>
            <h2 id={headingId}>{dep.name}</h2>
            <p className="grave-drawer__version">
              <code>{dep.resolvedVersion}</code> · {dep.kind === 'dev' ? 'Development' : 'Production'} dependency · requested{' '}
              <code>{dep.range}</code>
            </p>
          </div>
          <button ref={closeRef} type="button" className="grave-drawer__close" onClick={requestClose} aria-label="Close dependency details">
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <div className="grave-drawer__scroll">
          <div className="grave-drawer__scene">
            <GraveVisual state={verdict.state} seed={dep.name} sizes="(max-width: 640px) 100vw, 520px" />
            <div className="grave-drawer__verdict">
              <StateBadge state={verdict.state} />
              <p><strong><CountUp value={verdict.score} duration={700} /></strong><span>/100 health</span></p>
            </div>
          </div>

          <section className="evidence-section" aria-labelledby={`${headingId}-verdict`}>
            <p className="eyebrow">Classification</p>
            <h3 id={`${headingId}-verdict`}>“{verdict.epitaph}”</h3>
            <p className="evidence-section__meaning">{style.meaning}</p>
            {verdict.reasons.length > 0 && (
              <ul className="evidence-reasons">
                {verdict.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
              </ul>
            )}
          </section>

          {(!result.complete || result.warnings.length > 0) && (
            <section className="evidence-warning" aria-label="Incomplete evidence warnings">
              <strong>Evidence is incomplete</strong>
              <p>Some sources failed or were skipped. This verdict may be missing signals.</p>
              {result.warnings.length > 0 && (
                <ul>
                  {result.warnings.map((warning, index) => (
                    <li key={`${warning.code}-${index}`}>
                      <code>{warning.code}</code>{warning.source ? ` · ${warning.source}` : ''}: {warning.message}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="evidence-section" aria-labelledby={`${headingId}-signals`}>
            <div className="evidence-section__heading">
              <div>
                <p className="eyebrow">Raw signals</p>
                <h3 id={`${headingId}-signals`}>Source evidence</h3>
              </div>
              <span className="evidence-fetched">Fetched {fmtDateTime(signals.fetchedAt)}</span>
            </div>
            <dl className="signal-list">
              <div><dt>npm package</dt><dd><SafeLink href={npmUrl}>{signals.name}</SafeLink></dd></div>
              <div><dt>Resolved version</dt><dd><code>{signals.resolvedVersion}</code></dd></div>
              <div><dt>Weekly downloads</dt><dd>{signals.weeklyDownloads === null ? 'Unknown' : signals.weeklyDownloads.toLocaleString('en-US')}</dd></div>
              <div><dt>Last publish</dt><dd>{fmtDate(signals.lastPublishAt)}</dd></div>
              <div><dt>Last commit</dt><dd>{fmtDate(signals.lastCommitAt)}</dd></div>
              <div>
                <dt>Repository status</dt>
                <dd>{signals.repoStatus}{signals.repoUrl && <> · <SafeLink href={signals.repoUrl}>Repository / GitHub</SafeLink></>}</dd>
              </div>
              <div><dt>npm deprecation</dt><dd>{signals.deprecatedMessage ?? 'No deprecation notice'}</dd></div>
              <div>
                <dt>e18e replacement signal</dt>
                <dd>
                  {signals.e18e
                    ? `${signals.e18e.kind}: ${signals.e18e.replacements.length > 0 ? signals.e18e.replacements.join(', ') : 'no named replacements'}`
                    : 'No replacement signal'}
                </dd>
              </div>
              <div><dt>OSV query</dt><dd><SafeLink href={osvQueryUrl}>View npm advisories for {dep.name}</SafeLink></dd></div>
              <div><dt>Fetched at</dt><dd>{fmtDateTime(signals.fetchedAt)}</dd></div>
            </dl>

            <div className="vulnerability-list">
              <h4>Known vulnerabilities ({signals.vulns.length})</h4>
              {signals.vulns.length === 0 ? (
                <p>No vulnerabilities returned by OSV for this version.</p>
              ) : (
                <ul>
                  {signals.vulns.map((vulnerability, index) => (
                    <li key={`${vulnerability.id}-${index}`}>
                      <div>
                        <strong>{vulnerability.id || 'Unidentified advisory'}</strong>
                        <span>{vulnerability.severity} severity</span>
                      </div>
                      <p>{vulnerability.hasFix ? `Fixed in ${vulnerability.fixedVersion ?? 'an unspecified version'}` : 'No fixed version known'}</p>
                      {vulnerability.id && (
                        <SafeLink href={`https://osv.dev/vulnerability/${encodeURIComponent(vulnerability.id)}`}>OSV advisory</SafeLink>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="evidence-section" aria-labelledby={`${headingId}-prescriptions`}>
            <p className="eyebrow">Migration paths</p>
            <h3 id={`${headingId}-prescriptions`}>Prescriptions</h3>
            <PrescriptionList result={result.prescriptions} />
          </section>

          {canResurrect && (
            <section className="resurrect-panel" aria-labelledby={`${headingId}-resurrect`}>
              <p className="eyebrow">Test-verified migration</p>
              <h3 id={`${headingId}-resurrect`}>Bring this dependency back to life</h3>
              <p>Use Revenant in Kiro to migrate away from this package while keeping the existing test suite green.</p>
              {!showPrompt ? (
                <button type="button" className="btn-primary resurrect-panel__action" onClick={() => setShowPrompt(true)}>
                  Resurrect in Kiro
                </button>
              ) : (
                <div className="resurrect-panel__prompt">
                  <pre tabIndex={0}><code>{resurrectionPrompt(dep.name)}</code></pre>
                  <div className="resurrect-panel__actions">
                    <button type="button" className="secondary-button" onClick={copyPrompt}>Copy prompt</button>
                    <SafeLink href="https://www.npmjs.com/package/revenant-mcp">Install revenant-mcp</SafeLink>
                  </div>
                  <p className="copy-status" role="status" aria-live="polite">{copyStatus}</p>
                </div>
              )}
            </section>
          )}
        </div>
      </section>
    </div>
  );
}
