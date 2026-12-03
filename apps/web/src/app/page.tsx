import Link from 'next/link';
import { CemeteryScene } from '@/components/landing/cemetery-scene';
import { LifecyclePlots } from '@/components/landing/lifecycle-plots';
import { ProcessTimeline } from '@/components/landing/process-timeline';
import { RepoForm } from '@/components/repo-form';
import { EXAMPLE_REPOS } from '@/lib/example-repos';

const GITHUB_REPO = 'https://github.com/asgerami/revenant';
const MCP_PACKAGE = 'https://www.npmjs.com/package/revenant-mcp';

export default function Home(): React.ReactElement {
  return (
    <main id="main" className="landing-atmosphere">
      <section className="hero-section site-shell" aria-labelledby="hero-title">
        <div className="hero-copy grave-rise">
          <p className="eyebrow">Dependency afterlife intelligence</p>
          <h1 id="hero-title" className="display-title">
            Your codebase has a <em>graveyard.</em>
          </h1>
          <p className="hero-lede">
            Revenant finds packages that vulnerability scanners miss, shows the evidence, and gives Kiro a tested path
            off every dead dependency.
          </p>
          <div id="scan" className="scan-anchor">
            <RepoForm />
          </div>
          <div className="verified-repos" aria-label="Verified example repositories">
            <span>Verified examples</span>
            <ul>
              {EXAMPLE_REPOS.map((example) => (
                <li key={`${example.owner}/${example.repo}`}>
                  <Link href={`/r/${example.owner}/${example.repo}`}>
                    <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 1.5a6.5 6.5 0 0 0-2.05 12.67c.33.06.44-.14.44-.31v-1.27c-1.83.4-2.22-.78-2.22-.78-.3-.76-.73-.96-.73-.96-.6-.41.04-.4.04-.4.66.05 1.01.68 1.01.68.59 1.01 1.54.72 1.92.55.06-.43.23-.72.42-.88-1.46-.17-3-.73-3-3.22 0-.71.25-1.29.68-1.75-.07-.17-.3-.83.06-1.73 0 0 .55-.18 1.79.67A6.23 6.23 0 0 1 8 4.75c.55 0 1.1.07 1.62.22 1.24-.85 1.79-.67 1.79-.67.36.9.13 1.56.06 1.73.42.46.68 1.04.68 1.75 0 2.5-1.54 3.05-3 3.21.24.2.44.6.44 1.2v1.67c0 .17.12.37.45.31A6.5 6.5 0 0 0 8 1.5Z" fill="currentColor" /></svg>
                    {example.owner}/{example.repo}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="hero-visual">
          <CemeteryScene />
        </div>
      </section>

      <section className="evidence-section site-shell" aria-labelledby="evidence-title">
        <div className="evidence-strip stone-surface">
          <p className="evidence-number" aria-hidden="true">Nearly half</p>
          <div>
            <h2 id="evidence-title">Nearly half of production dependencies are stalled or end-of-life.</h2>
            <p>
              Most have no CVEs, so vulnerability scanners never flag them. Revenant looks beyond vulnerability counts
              to maintenance, deprecation, repository health, and community movement.
            </p>
          </div>
        </div>
      </section>

      <section id="lifecycle" className="section-block site-shell" aria-labelledby="lifecycle-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">A legible cemetery</p>
            <h2 id="lifecycle-title" className="section-title">Five states. No false alarms.</h2>
          </div>
          <p>Every plot maps to source evidence. Age alone never makes a package a problem.</p>
        </div>
        <LifecyclePlots />
      </section>

      <section id="how-it-works" className="section-block ritual-section site-shell" aria-labelledby="process-title">
        <div className="section-heading section-heading-centered">
          <div>
            <p className="eyebrow">The examination ritual</p>
            <h2 id="process-title" className="section-title">From manifest to migration plan.</h2>
          </div>
          <p>Signals arrive independently, so the graveyard fills as each package resolves.</p>
        </div>
        <ProcessTimeline />
      </section>

      <section className="section-block site-shell" aria-labelledby="resurrection-title">
        <div className="power-spotlight stone-surface">
          <div className="power-copy">
            <p className="eyebrow">Revenant × Kiro</p>
            <h2 id="resurrection-title" className="section-title">Detection is only the first half.</h2>
            <p>
              The Revenant power teaches Kiro a safe migration procedure: establish a test baseline, replace the dead
              package, run the tests again, and record the proof.
            </p>
            <div className="power-actions">
              <a className="btn-primary" href={`${GITHUB_REPO}/tree/main/power`} target="_blank" rel="noreferrer">
                Install the Kiro power
              </a>
              <a className="secondary-button" href={MCP_PACKAGE} target="_blank" rel="noreferrer">
                View revenant-mcp
              </a>
            </div>
          </div>
          <div className="prompt-window" aria-label="Kiro resurrection prompt">
            <div className="prompt-window-bar">
              <span aria-hidden="true" />
              <span>KIRO / RESURRECTION</span>
              <span>READY</span>
            </div>
            <div className="prompt-command">
              <span aria-hidden="true">›</span>
              <code>resurrect my dead dependencies</code>
            </div>
            <ul className="prompt-checks" aria-label="Migration procedure">
              <li><span aria-hidden="true">01</span> Baseline tests</li>
              <li><span aria-hidden="true">02</span> Migrate safely</li>
              <li><span aria-hidden="true">03</span> Verify and report</li>
            </ul>
          </div>
        </div>

        <aside className="night-patrol" aria-labelledby="patrol-title">
          <div>
            <p className="eyebrow">On the horizon</p>
            <h2 id="patrol-title">Night Patrol <span>Coming soon</span></h2>
          </div>
          <p>Weekly patrols for watched repositories, with resurrection pull requests opened only after tests pass.</p>
        </aside>
      </section>
    </main>
  );
}
