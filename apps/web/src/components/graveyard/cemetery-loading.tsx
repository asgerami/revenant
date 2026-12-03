export function CemeteryLoading({ empty = false }: { empty?: boolean }): React.ReactElement {
  return (
    <section className="cemetery-loading" aria-label={empty ? 'No dependencies found' : 'Scanning repository'}>
      <svg className="cemetery-loading__scene" viewBox="0 0 760 210" aria-hidden="true" focusable="false">
        <circle className="cemetery-loading__moon" cx="640" cy="45" r="28" />
        <path className="cemetery-loading__ridge" d="M0 128c85-29 161-18 243 2 91 23 171 7 254-12 89-20 177-13 263 14v78H0Z" />
        <g className="cemetery-loading__stones">
          <path d="M92 164v-38c0-17 13-29 31-29s31 12 31 29v38Z" />
          <path d="M252 167v-52c0-19 15-33 35-33s35 14 35 33v52Z" />
          <path d="M441 164v-34c0-15 12-25 27-25s27 10 27 25v34Z" />
        </g>
        <g className="cemetery-loading__fog cemetery-loading__fog--one">
          <path d="M-40 148c125-37 208 23 334-3 134-27 267 27 506-8" />
        </g>
        <g className="cemetery-loading__fog cemetery-loading__fog--two">
          <path d="M-70 184c153-27 244 13 374-5 172-23 292 23 523-1" />
        </g>
      </svg>
      {!empty && <span className="cemetery-loading__lantern" aria-hidden="true" />}
      <div className="cemetery-loading__copy">
        <p className="eyebrow">{empty ? 'The grounds are quiet' : 'Surveying the grounds'}</p>
        <h2>{empty ? 'No dependencies found' : 'Reading the manifest and gathering evidence'}</h2>
        <p>
          {empty
            ? 'This repository has no direct dependencies to classify.'
            : 'Plots will rise here as each dependency resolves. The slowest source will not hold back the rest.'}
        </p>
      </div>
    </section>
  );
}
