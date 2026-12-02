import Link from 'next/link';
import { RepoForm } from '@/components/repo-form';
import { EXAMPLE_REPOS } from '@/lib/example-repos';
import { LIFECYCLE_ORDER, lifecycleStyle } from '@/lib/lifecycle-style';

const STEPS = [
  { n: 1, title: 'Paste a repo', body: 'Give us a public GitHub repository. We read its package.json and lockfile.' },
  { n: 2, title: 'Meet the graveyard', body: 'Every direct dependency gets a lifecycle state, a score, an epitaph and the signals behind them.' },
  { n: 3, title: 'Resurrect', body: 'Each dead or dying package comes with prescriptions. The Revenant power in Kiro migrates the code and runs your tests.' },
];

export default function Home(): React.ReactElement {
  return (
    <main id="main" className="mx-auto w-full max-w-6xl space-y-16 px-4 py-12 sm:px-6">
      <section aria-labelledby="hero" className="space-y-6">
        <h1 id="hero" className="max-w-3xl text-4xl font-bold sm:text-5xl">
          Your dependencies are dying and nobody tells you.
        </h1>
        <p className="max-w-2xl text-lg text-dim">
          Revenant finds the dead packages in your codebase and brings your code back to life.
        </p>
        <RepoForm />
        <div>
          <p className="text-sm text-dim">Or try one:</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {EXAMPLE_REPOS.map((e) => (
              <li key={`${e.owner}/${e.repo}`}>
                <Link href={`/r/${e.owner}/${e.repo}`} className="tab inline-block">
                  {e.owner}/{e.repo}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="problem" className="space-y-4">
        <h2 id="problem" className="text-2xl font-bold">
          The problem, in numbers
        </h2>
        <div className="rounded-lg border border-border bg-panel p-6">
          <p className="text-2xl font-bold sm:text-3xl">Nearly half</p>
          <p className="mt-1 text-dim">
            of production dependencies are stalled or end-of-life. Most of them have no CVEs, so vulnerability scanners
            never flag them.
          </p>
        </div>
        <p className="text-dim">
          Detection tools exist. None of them migrate your code off the dead package and prove nothing broke.
        </p>
      </section>

      <section aria-labelledby="states" className="space-y-4">
        <h2 id="states" className="text-2xl font-bold">
          Five states, no guessing
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {LIFECYCLE_ORDER.slice()
            .reverse()
            .map((st) => {
              const s = lifecycleStyle(st);
              return (
                <li key={st} className={`rounded-lg border border-border border-l-4 bg-panel p-3 ${s.accent}`}>
                  <p className={`font-semibold ${s.text}`}>
                    <span aria-hidden="true">{s.icon} </span>
                    {s.label}
                  </p>
                  <p className="mt-1 text-sm text-dim">{s.meaning}</p>
                </li>
              );
            })}
        </ul>
        <p className="text-sm text-dim">Dormant is not a problem. Old and stable is fine, and we say so.</p>
      </section>

      <section aria-labelledby="how" className="space-y-4">
        <h2 id="how" className="text-2xl font-bold">
          How it works
        </h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((s) => (
            <li key={s.n} className="rounded-lg border border-border bg-panel p-4">
              <p className="text-sm text-dim">Step {s.n}</p>
              <h3 className="mt-1 font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm text-dim">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="more" className="grid gap-4 md:grid-cols-2">
        <h2 id="more" className="sr-only">
          Kiro power and Night Patrol
        </h2>
        <div className="rounded-lg border border-border bg-panel p-4">
          <h3 className="font-semibold">Revenant power for Kiro</h3>
          <p className="mt-1 text-sm text-dim">
            Teaches a Kiro agent a safe, test-verified migration procedure: baseline tests, migrate, re-run tests, then a
            RESURRECTION.md report.
          </p>
        </div>
        <div className="rounded-lg border border-dashed border-border bg-panel p-4">
          <h3 className="font-semibold">
            Night Patrol <span className="ml-2 text-xs font-normal text-amber-300">coming soon</span>
          </h3>
          <p className="mt-1 text-sm text-dim">
            A weekly patrol of watched repos that opens resurrection PRs on its own. Not available yet.
          </p>
        </div>
      </section>
    </main>
  );
}
