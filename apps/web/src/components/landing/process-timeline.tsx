const STEPS = [
  {
    number: '01',
    title: 'Read the manifest',
    body: 'Paste a public GitHub repository. Revenant resolves its direct npm dependencies without running its code.',
    detail: 'package.json + lockfile',
  },
  {
    number: '02',
    title: 'Gather the signals',
    body: 'Registry status, repository activity, downloads, vulnerabilities, and community replacements are checked at the source.',
    detail: 'npm · GitHub · OSV · e18e',
  },
  {
    number: '03',
    title: 'Plan the resurrection',
    body: 'Every package gets a state, evidence, and a migration prescription that Kiro can execute and verify with your tests.',
    detail: 'classify · prescribe · verify',
  },
] as const;

export function ProcessTimeline(): React.ReactElement {
  return (
    <ol className="ritual-timeline">
      {STEPS.map((step) => (
        <li key={step.number} className="ritual-step">
          <div className="ritual-marker" aria-hidden="true">
            <span>{step.number}</span>
          </div>
          <div className="ritual-copy">
            <p className="eyebrow">Step {step.number}</p>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
            <code>{step.detail}</code>
          </div>
        </li>
      ))}
    </ol>
  );
}
