'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { parseRepoInput } from '@/lib/scan-reducer';

export function RepoForm(): React.ReactElement {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  function submit(e: React.FormEvent): void {
    e.preventDefault();
    const parsed = parseRepoInput(value);
    if (!parsed) {
      setError('Enter a public GitHub repo as owner/repo or a github.com URL.');
      return;
    }
    setError(null);
    router.push(`/r/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`);
  }

  return (
    <form onSubmit={submit} noValidate className="w-full max-w-xl">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Public GitHub repository
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="owner/repo or https://github.com/owner/repo"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className="min-w-0 flex-1 rounded-md border border-border bg-panel px-3 py-2.5 placeholder:text-dim"
        />
        <button type="submit" className="btn-primary">
          Raise the dead
        </button>
      </div>
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}
