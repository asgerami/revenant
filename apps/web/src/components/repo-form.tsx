'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { parseRepoInput } from '@/lib/scan-reducer';

export function RepoForm(): React.ReactElement {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;

  function submit(event: React.FormEvent): void {
    event.preventDefault();
    const parsed = parseRepoInput(value);
    if (!parsed) {
      setError('Enter a public GitHub repo as owner/repo or a github.com URL.');
      return;
    }

    setError(null);
    startTransition(() => {
      router.push(`/r/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`);
    });
  }

  function changeValue(nextValue: string): void {
    setValue(nextValue);
    if (error) setError(null);
  }

  return (
    <form onSubmit={submit} noValidate className="repo-form">
      <label htmlFor={id}>Public GitHub repository</label>
      <p id={descriptionId} className="repo-form-description">Paste a URL or enter owner/repo. Public repositories only.</p>
      <div className={`repo-command ${error ? 'repo-command-error' : ''}`}>
        <svg className="repo-github-mark" aria-hidden="true" viewBox="0 0 24 24">
          <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.94c-2.78.6-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.35 1.09 2.92.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.67-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02A9.57 9.57 0 0 1 12 6.77c.85 0 1.69.11 2.48.33 1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.69 1.03 1.58 1.03 2.67 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" fill="currentColor" />
        </svg>
        <input
          id={id}
          value={value}
          onChange={(event) => changeValue(event.target.value)}
          placeholder="github.com/owner/repository"
          autoComplete="off"
          spellCheck={false}
          inputMode="url"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${descriptionId} ${errorId}` : descriptionId}
        />
        <button type="submit" className="btn-primary" disabled={isPending} aria-busy={isPending}>
          {isPending ? 'Opening…' : 'Open graveyard'}
          <span aria-hidden="true">↗</span>
        </button>
      </div>
      {error && <p id={errorId} role="alert" className="repo-form-error">{error}</p>}
    </form>
  );
}
