import { Graveyard } from '@/components/graveyard';

export default function RepoPage({
  params,
  searchParams,
}: {
  params: { owner: string; repo: string };
  searchParams: { view?: string | string[] };
}): React.ReactElement {
  const owner = decodeURIComponent(params.owner);
  const repo = decodeURIComponent(params.repo);
  const view = searchParams.view === 'table' ? 'table' : 'cards';
  return (
    <main id="main" className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Graveyard owner={owner} repo={repo} view={view} />
    </main>
  );
}
