// SVG filters that make flat shapes read as dry-brush gouache: ragged edges,
// streaks where the brush ran dry, and pigment that pools unevenly. Each seed is a
// different brush, so neighbouring shapes do not share one texture.
export const SEEDS = [1, 2, 3];

export function Filters() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      <defs>
        {SEEDS.map((seed) => (
          <filter key={seed} id={`brush-${seed}`} x="-10%" y="-10%" width="120%" height="120%">
            {/* Long horizontal streaks: where the noise is dark, the brush left paper bare. */}
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.004 0.16"
              numOctaves="3"
              seed={seed}
              result="streaks"
            />
            <feColorMatrix
              in="streaks"
              type="matrix"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  4 0 0 0 -1.25"
              result="cover"
            />
            <feComposite in="SourceGraphic" in2="cover" operator="in" result="painted" />
            {/* Pigment pools unevenly: a slow mottle darkens parts of the fill. */}
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012"
              numOctaves="2"
              seed={seed + 10}
              result="mottle"
            />
            <feColorMatrix
              in="mottle"
              type="matrix"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.5 0 0 0 -0.12"
              result="shade"
            />
            <feComposite in="shade" in2="painted" operator="in" result="pooled" />
            <feMerge result="body">
              <feMergeNode in="painted" />
              <feMergeNode in="pooled" />
            </feMerge>
            {/* Ragged edges: the outline wanders a few pixels, as a brush does. */}
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.03"
              numOctaves="3"
              seed={seed + 20}
              result="wobble"
            />
            <feDisplacementMap
              in="body"
              in2="wobble"
              scale="14"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        ))}
        {SEEDS.map((seed) => (
          // A fully loaded brush: solid colour, only the edge wanders.
          <filter key={seed} id={`edge-${seed}`} x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.02"
              numOctaves="3"
              seed={seed + 30}
              result="wobble"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="wobble"
              scale="12"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        ))}
      </defs>
    </svg>
  );
}

// Grain over the whole frame, multiplied into everything below. A static
// image, so the browser rasterises it once rather than on every frame.
export function Paper() {
  return (
    <img
      src="/paper.svg"
      alt=""
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        mixBlendMode: "multiply",
      }}
    />
  );
}
