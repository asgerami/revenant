const legend = [
  ['Alive', 'Lantern & sapling'],
  ['Dormant', 'Flowers, no cracks'],
  ['Dying', 'Cracked stone & candle'],
  ['Dead', 'Dim full tombstone'],
  ['Zombie', 'Disturbed earth'],
] as const;

export function CemeteryScene(): React.ReactElement {
  return (
    <figure className="cemetery-figure" aria-labelledby="cemetery-caption">
      <svg
        className="cemetery-scene"
        viewBox="0 0 720 560"
        role="img"
        aria-labelledby="cemetery-title cemetery-description"
        xmlns="http://www.w3.org/2000/svg"
      >
        <title id="cemetery-title">A moonlit dependency cemetery</title>
        <desc id="cemetery-description">
          Five plots show maintained, stable, vulnerable, deprecated, and heavily used dead packages through distinct grave scenes.
        </desc>
        <defs>
          <radialGradient id="moonGlow" cx="50%" cy="45%" r="55%">
            <stop offset="0" stopColor="#f1f0db" stopOpacity=".96" />
            <stop offset=".62" stopColor="#b8c7e4" stopOpacity=".64" />
            <stop offset="1" stopColor="#8699c2" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#171b2a" />
            <stop offset="1" stopColor="#090a11" />
          </linearGradient>
          <filter id="softGlow" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="7" />
          </filter>
        </defs>

        <g className="scene-moon">
          <circle cx="514" cy="118" r="112" fill="url(#moonGlow)" />
          <circle cx="514" cy="118" r="65" fill="#dce3e9" />
          <circle cx="536" cy="99" r="10" fill="#b8c4d3" opacity=".36" />
          <circle cx="487" cy="139" r="15" fill="#b8c4d3" opacity=".24" />
          <circle cx="540" cy="143" r="6" fill="#b8c4d3" opacity=".28" />
        </g>

        <g fill="#aab8d4" opacity=".75">
          <circle cx="75" cy="77" r="1.5" /><circle cx="137" cy="52" r="2" /><circle cx="216" cy="103" r="1" />
          <circle cx="298" cy="62" r="1.4" /><circle cx="365" cy="121" r="1.2" /><circle cx="659" cy="63" r="1.6" />
          <circle cx="684" cy="161" r="1" /><circle cx="39" cy="173" r="1" /><circle cx="245" cy="38" r="1" />
        </g>

        <path d="M0 294c86-45 159-35 238-8 94 31 164 20 244-19 91-44 165-32 238 7v286H0V294Z" fill="url(#ground)" />
        <path d="M0 328c105-31 180-17 257 7 94 29 174 14 262-12 78-23 142-17 201 8" stroke="#384052" strokeWidth="2" opacity=".7" />

        <g className="scene-fog" fill="none" strokeLinecap="round">
          <path d="M-35 367c131-35 227 31 355-3 111-30 214-1 304 4 45 3 87-4 131-20" stroke="#a8b7ca" strokeOpacity=".16" strokeWidth="25" />
          <path d="M-50 410c112-31 231 9 334-9 142-25 262 25 480-7" stroke="#d0d7df" strokeOpacity=".1" strokeWidth="17" />
        </g>

        <g className="plot plot-alive">
          <ellipse cx="112" cy="474" rx="69" ry="15" fill="#05070b" opacity=".7" />
          <path d="M111 455v-70m0 18-15-12m15 27 18-15" stroke="#809988" strokeWidth="4" strokeLinecap="round" />
          <path d="M96 390c-10-13-25-8-24 5 10 5 18 3 24-5Zm33 12c11-14 25-8 24 5-10 5-18 3-24-5Z" fill="#758e81" />
          <path d="M83 444h24v30H83z" fill="#242c33" stroke="#8796a5" strokeWidth="2" />
          <path d="m87 444 8-11 8 11" stroke="#8796a5" strokeWidth="2" fill="none" />
          <circle className="lantern-glow" cx="95" cy="458" r="20" fill="#73f5b2" opacity=".12" filter="url(#softGlow)" />
          <path className="lantern-flame" d="M95 465c-7-8 0-14 3-19 1 6 7 9 4 15-1 3-3 5-7 4Z" fill="#a8ffd1" />
        </g>

        <g className="plot plot-dormant">
          <ellipse cx="245" cy="480" rx="70" ry="14" fill="#05070b" opacity=".7" />
          <path d="M210 455v-60c0-19 14-33 34-33s34 14 34 33v60H210Z" fill="#3b414c" stroke="#727c8d" strokeWidth="3" />
          <path d="M221 420h46M229 432h30" stroke="#81899a" strokeWidth="3" strokeLinecap="round" opacity=".6" />
          <g fill="#9a8aa2" stroke="#b7a9bd" strokeWidth="1.5">
            <circle cx="199" cy="452" r="5" /><circle cx="209" cy="460" r="5" /><circle cx="289" cy="455" r="5" />
          </g>
          <path d="m199 459 7 19m4-12-1 12m80-17-5 17" stroke="#667d70" strokeWidth="2" />
        </g>

        <g className="plot plot-dying">
          <ellipse cx="384" cy="478" rx="70" ry="15" fill="#05070b" opacity=".75" />
          <path d="M345 457v-69c0-20 17-37 38-37s38 17 38 37v69h-76Z" fill="#373b46" stroke="#777f91" strokeWidth="3" />
          <path d="m385 352-8 34 12 13-10 21 9 37" stroke="#171923" strokeWidth="4" fill="none" />
          <path d="M430 458h20v20h-20zM433 458l7-10 7 10" fill="#282d36" stroke="#747e8d" strokeWidth="2" />
          <path className="candle-flame" d="M440 458c-6-7 0-12 2-17 1 5 6 8 3 13-1 3-2 4-5 4Z" fill="#d9b978" />
        </g>

        <g className="plot plot-dead">
          <ellipse cx="525" cy="484" rx="72" ry="15" fill="#05070b" opacity=".8" />
          <path d="M482 462v-79c0-24 19-43 43-43s43 19 43 43v79h-86Z" fill="#2c303a" stroke="#626b7c" strokeWidth="3" />
          <path d="M501 397h48M513 410h24" stroke="#687181" strokeWidth="3" strokeLinecap="round" opacity=".6" />
          <path d="M474 462h103" stroke="#747d8c" strokeWidth="4" />
          <path d="M489 472h73" stroke="#353a45" strokeWidth="9" strokeLinecap="round" />
        </g>

        <g className="plot plot-zombie">
          <ellipse cx="651" cy="485" rx="69" ry="18" fill="#141019" stroke="#62596d" strokeWidth="3" strokeDasharray="8 6" />
          <path d="M635 467c-2-25-3-50 6-58 4-3 8 0 8 5v21-36c0-8 10-8 10 0v32-28c0-8 10-7 10 1v30-21c0-7 9-6 9 1v34c0 9-5 16-12 21" fill="#667063" stroke="#9aa597" strokeWidth="3" strokeLinejoin="round" />
          <path d="m596 476 20-9m51 14 19-8m-75 19 18-9" stroke="#6b6273" strokeWidth="4" strokeLinecap="round" />
        </g>

        <path d="M13 510c125-17 222 10 336 0 149-13 247 14 381-2" stroke="#596172" strokeOpacity=".35" strokeWidth="2" />
      </svg>
      <figcaption id="cemetery-caption" className="scene-legend">
        {legend.map(([state, visual]) => (
          <span key={state}><strong>{state}</strong><small>{visual}</small></span>
        ))}
      </figcaption>
    </figure>
  );
}
