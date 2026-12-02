'use client';

import { useEffect, useState } from 'react';

export function BadgeSnippet({ owner, repo }: { owner: string; repo: string }): React.ReactElement {
  const [origin, setOrigin] = useState('https://YOUR-REVENANT-HOST');
  const [status, setStatus] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const o = encodeURIComponent(owner);
  const r = encodeURIComponent(repo);
  const md = `[![Revenant graveyard](${origin}/badge/${o}/${r})](${origin}/r/${o}/${r})`;

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(md);
      setStatus('Copied to clipboard.');
    } catch {
      setStatus('Copy failed. Select the text and copy it by hand.');
    }
    window.setTimeout(() => setStatus(''), 3000);
  }

  return (
    <section aria-labelledby="badge-h" className="rounded-lg border border-border bg-panel p-4">
      <h2 id="badge-h" className="text-sm font-semibold">
        README badge
      </h2>
      <p className="mt-1 text-xs text-dim">Paste this into your README to show your graveyard count.</p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <pre className="min-w-0 flex-1 overflow-x-auto rounded-md border border-border bg-black/40 p-2 text-xs" tabIndex={0}>
          <code>{md}</code>
        </pre>
        <button type="button" onClick={() => void copy()} className="btn-primary self-start">
          Copy markdown
        </button>
      </div>
      <p role="status" className="mt-1 min-h-4 text-xs text-dim">
        {status}
      </p>
    </section>
  );
}
