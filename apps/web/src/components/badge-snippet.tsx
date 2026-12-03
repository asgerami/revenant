'use client';

import { useEffect, useRef, useState } from 'react';

export function BadgeSnippet({ owner, repo }: { owner: string; repo: string }): React.ReactElement {
  const [origin, setOrigin] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const codeRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const encodedOwner = encodeURIComponent(owner);
  const encodedRepo = encodeURIComponent(repo);
  const badgeUrl = origin ? `${origin}/badge/${encodedOwner}/${encodedRepo}` : null;
  const markdown = origin && badgeUrl
    ? `[![Revenant graveyard](${badgeUrl})](${origin}/r/${encodedOwner}/${encodedRepo})`
    : '';

  const clearStatusLater = (): void => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setStatus(''), 3000);
  };

  const copy = async (): Promise<void> => {
    if (!markdown) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    try {
      await navigator.clipboard.writeText(markdown);
      setStatus('Copied to clipboard.');
    } catch {
      setStatus('Copy failed. Select the markdown and copy it by hand.');
    }
    clearStatusLater();
  };

  const selectCode = (): void => {
    if (!codeRef.current || !markdown) return;
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(codeRef.current);
    selection?.removeAllRanges();
    selection?.addRange(range);
  };

  return (
    <section aria-labelledby="badge-heading" className="badge-surface">
      <div className="badge-surface__intro">
        <div>
          <p className="eyebrow">Share the findings</p>
          <h2 id="badge-heading">README badge</h2>
          <p>Add the live graveyard count to your repository.</p>
        </div>
        <div className="badge-preview" aria-label="Badge preview">
          {badgeUrl ? (
            // The SVG badge endpoint is already a final-size image; Next image optimization would only proxy it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={badgeUrl} alt={`${owner}/${repo} Revenant graveyard badge`} />
          ) : <span>Preparing preview…</span>}
        </div>
      </div>
      <div className="badge-code-row">
        <pre tabIndex={markdown ? 0 : -1} onClick={selectCode} onFocus={selectCode} aria-label="Badge markdown. Focus to select all.">
          <code ref={codeRef}>{markdown || 'Preparing…'}</code>
        </pre>
        <button type="button" onClick={() => void copy()} className="badge-copy-button" disabled={!markdown}>
          {status === 'Copied to clipboard.' ? 'Copied' : markdown ? 'Copy markdown' : 'Preparing…'}
        </button>
      </div>
      <p className="badge-copy-status" aria-live="polite" aria-atomic="true">{status}</p>
    </section>
  );
}
