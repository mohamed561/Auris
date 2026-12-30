import { useState } from 'react';

const ART = {
  astronaut: { src: '/art/astronaut-music.webp', label: 'A floating astronaut surrounded by stars and music' },
  nebula: { src: '/art/nebula-orbit.webp', label: 'A violet planet and its orbit among the stars' },
  listener: { src: '/art/dream-listener.webp', label: 'A listener drifting through a field of stars' },
};

const stars = [[26, 54, 2], [74, 32, 1.5], [119, 68, 1.5], [191, 28, 2], [248, 55, 1.5], [301, 26, 2], [374, 56, 1.5], [424, 33, 2], [53, 129, 1.5], [410, 141, 1.5], [38, 242, 2], [124, 282, 1.5], [343, 288, 2], [423, 243, 1.5]];

export default function SpaceArt({ scene = 'astronaut', compact = false }) {
  const [missing, setMissing] = useState(false);
  const art = ART[scene] || ART.astronaut;
  return (
    <div className={`space-art ${compact ? 'compact' : ''}`} role="img" aria-label={art.label}>
      {!missing && <img src={art.src} alt="" onError={() => setMissing(true)} />}
      {missing && (
        <svg className="space-art-fallback" viewBox="0 0 460 320" aria-hidden="true">
          <defs>
            <radialGradient id={`nebula-${scene}`}><stop stopColor="var(--art-glow)" stopOpacity=".5" /><stop offset="1" stopColor="var(--art-glow)" stopOpacity="0" /></radialGradient>
          </defs>
          <ellipse cx="238" cy="168" rx="204" ry="146" fill={`url(#nebula-${scene})`} />
          {stars.map(([x, y, r], i) => <circle key={i} className="art-star" cx={x} cy={y} r={r} />)}
          <path className="art-orbit" d="M23 210C103 54 332 30 437 140" />
          <path className="art-orbit faint" d="M51 266C152 126 340 89 418 213" />
          <g className="art-planet">
            <circle cx="365" cy="83" r="26" />
            <ellipse cx="365" cy="83" rx="49" ry="12" transform="rotate(-18 365 83)" />
            <path d="M345 80c10-12 25-14 37-7" />
          </g>
          {scene === 'listener' ? (
            <g className="art-person">
              <path className="art-hair" d="M193 219c-20-30-28-66-12-97 14-29 46-42 71-26 19 12 25 40 14 57-8 13-21 16-34 13-5 17-2 36 9 52l-23 14z" />
              <path className="art-face" d="M236 109c20 1 34 17 34 37 0 10-5 17-13 22l-3 20-22-10c-9-7-15-19-14-33 1-21 7-35 18-36z" />
              <path d="M218 169c8 4 17 4 25 1m-5 25c-13 13-21 31-21 52m23-36c30 7 55 30 64 57" />
              <path className="art-hair-flow" d="M198 153C151 137 130 173 99 161c29 29 48 45 88 39m18-14c-56 16-75 55-113 49 42 22 85 10 116-16m6-37c-41 4-57 26-85 26" />
            </g>
          ) : scene === 'nebula' ? (
            <g className="art-hand">
              <circle className="art-moon" cx="229" cy="112" r="36" />
              <path d="M138 235c21-27 42-42 64-43l10-30c4-11 18-10 20 1l-2 19 14-22c7-10 20-3 15 8l-8 18 15-14c9-7 18 2 11 11l-14 19 21-7c12-4 16 8 6 14l-35 24c-31 20-56 23-88 19z" />
              <path d="M205 191c7 8 17 11 27 8" />
              <path className="art-orbit" d="M175 111c12-39 58-64 99-50" />
            </g>
          ) : (
            <g className="art-astronaut">
              <path className="art-pack" d="M160 147l-24 10 5 35 27 2z" />
              <path className="art-suit" d="M165 153c18-15 44-16 60-2l9 36-22 33-41-13-16-28z" />
              <circle className="art-helmet" cx="177" cy="117" r="35" />
              <path className="art-visor" d="M158 113c2-16 13-25 28-24 14 1 22 12 19 24-4 14-16 20-29 19-11-1-19-8-18-19z" />
              <path className="art-suit" d="M164 177c-23 8-41 2-54-16l-17 8c9 32 34 46 71 38m46-15c20 0 33 11 41 31l-13 11c-24-15-43-20-60-14" />
              <path className="art-suit" d="M171 206c-5 19-3 33 10 47l-16 12c-22-15-28-36-19-66m56 9c9 14 25 24 46 26l-2 17c-31 7-55-3-68-28" />
              <path className="art-detail" d="M171 157l21 3m-25 11l31 4m-25 14l28 4m-7-41v12m-13 11v10" />
            </g>
          )}
          <g className="art-notes">
            <path d="M286 152v-32l22-5v31" /><ellipse cx="281" cy="155" rx="7" ry="4" transform="rotate(-20 281 155)" /><ellipse cx="303" cy="149" rx="7" ry="4" transform="rotate(-20 303 149)" />
            <path d="M89 94V77l13-3v16" /><ellipse cx="85" cy="96" rx="5" ry="3" /><ellipse cx="98" cy="92" rx="5" ry="3" />
          </g>
          <path className="art-spark" d="M315 205v16m-8-8h16M119 212v12m-6-6h12" />
        </svg>
      )}
    </div>
  );
}
