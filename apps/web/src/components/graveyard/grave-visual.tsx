import type { LifecycleState } from '@revenant/core';

export function GraveVisual({ state }: { state: LifecycleState }): React.ReactElement {
  return (
    <svg
      className={`grave-visual grave-visual--${state.toLowerCase()}`}
      viewBox="0 0 320 184"
      aria-hidden="true"
      focusable="false"
    >
      <path className="grave-visual__horizon" d="M4 129c49-16 87-8 124 0 50 11 92-15 188 2v53H4Z" />
      <path className="grave-visual__turf" d="M0 151c51-14 101 8 156-2 53-10 105-8 164 5v30H0Z" />
      <path className="grave-visual__moss" d="M6 157c43-7 77 3 118 0m74 3c40-8 76-4 116 2" />

      {state === 'ALIVE' && (
        <g>
          <ellipse className="grave-visual__shadow" cx="167" cy="157" rx="76" ry="12" />
          <circle className="grave-visual__glow grave-motion-pulse" cx="111" cy="116" r="35" />
          <path className="grave-visual__branch" d="M190 153v-75m0 20-23-18m23 35 27-25" />
          <path className="grave-visual__state" d="M167 80c-18-21-39-13-36 7 14 9 27 6 36-7Zm50 10c18-23 41-12 37 8-16 8-28 5-37-8Z" />
          <path className="grave-visual__stone" d="M90 105h42v49H90z" />
          <path className="grave-visual__stone-line" d="m94 105 17-18 17 18m-29 14h24" />
          <path className="grave-visual__state grave-motion-flame" d="M111 143c-12-13-1-26 5-35 1 11 12 18 7 28-2 5-6 8-12 7Z" />
          <circle className="grave-visual__spark" cx="75" cy="73" r="2" />
          <circle className="grave-visual__spark" cx="230" cy="53" r="1.5" />
        </g>
      )}

      {state === 'DORMANT' && (
        <g>
          <ellipse className="grave-visual__shadow" cx="159" cy="158" rx="84" ry="12" />
          <path className="grave-visual__stone" d="M108 153V78c0-28 22-47 51-47s51 19 51 47v75Z" />
          <path className="grave-visual__stone-line" d="M128 91h62m-52 17h42" />
          <path className="grave-visual__moss-fill" d="M112 126c19-12 39-7 54 3 13 8 27 8 42 0v24h-96Z" />
          <g className="grave-visual__state">
            <circle cx="89" cy="137" r="7" /><circle cx="102" cy="146" r="6" />
            <circle cx="221" cy="140" r="7" /><circle cx="232" cy="149" r="5" />
          </g>
          <path className="grave-visual__branch" d="m91 143 8 18m3-10-1 11m122-17-6 17m15-9-2 10" />
        </g>
      )}

      {state === 'DYING' && (
        <g>
          <ellipse className="grave-visual__shadow" cx="158" cy="158" rx="86" ry="12" />
          <path className="grave-visual__stone" d="M101 153V73c0-31 25-53 57-53s57 22 57 53v80Z" />
          <path className="grave-visual__crack" d="m160 21-12 44 17 15-14 29 13 44m-8-74 25-17" />
          <path className="grave-visual__moss-fill" d="M105 134c19-8 34-6 48 2 19 11 38 9 58-2v19H105Z" />
          <path className="grave-visual__stone" d="M227 127h34v31h-34z" />
          <path className="grave-visual__stone-line" d="m231 127 13-17 13 17" />
          <circle className="grave-visual__glow grave-motion-pulse" cx="244" cy="119" r="22" />
          <path className="grave-visual__state grave-motion-flame" d="M244 128c-10-12 0-22 5-30 1 10 10 15 6 23-2 4-5 7-11 7Z" />
        </g>
      )}

      {state === 'DEAD' && (
        <g>
          <ellipse className="grave-visual__shadow" cx="160" cy="160" rx="94" ry="13" />
          <path className="grave-visual__stone grave-visual__stone--dim" d="M91 151V67c0-36 30-61 69-61s69 25 69 61v84Z" />
          <path className="grave-visual__stone-line" d="M121 82h78m-61 21h44" />
          <path className="grave-visual__moss-fill" d="M96 125c30-12 48 2 67 2 22 0 38-13 61-4v28H96Z" />
          <path className="grave-visual__base" d="M75 149h170v13H75zm25 13h120v10H100z" />
        </g>
      )}

      {state === 'ZOMBIE' && (
        <g>
          <ellipse className="grave-visual__earth" cx="160" cy="151" rx="108" ry="28" />
          <path className="grave-visual__earth-line" d="m60 147 31-12m-2 30 37-18m73 18 40-19m-12-12 28 11" />
          <g className="grave-motion-hand">
            <path className="grave-visual__hand" d="M137 144c-5-37-6-77 8-88 7-5 15 0 15 9v31-53c0-12 17-12 17 0v47-41c0-12 17-11 17 1v43-31c0-11 15-9 15 2v48c0 14-8 25-21 34" />
            <path className="grave-visual__hand-line" d="M160 96v28m17-34v32m17-29v28" />
          </g>
          <path className="grave-visual__moss" d="M43 169c43-12 65 2 94 4m54-1c30-10 54-8 87 0" />
        </g>
      )}
    </svg>
  );
}
