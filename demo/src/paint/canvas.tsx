import { random } from "reel";

// Load a flat brush unevenly. Group bristles by value so even the five
// simultaneous paintings need only a few SVG paths each.
function marks(seed: number, count: number, broad: boolean) {
  let d = "";
  for (let i = 0; i < count; i++) {
    const n = seed + i * 7;
    const x = Math.floor(random(n) * 940) - 140;
    const y = Math.floor(random(n + 1) * 470);
    const length = Math.floor(30 + random(n + 2) * (broad ? 185 : 63));
    const thickness = broad ? 4 + Math.floor(random(n + 3) * 17) : 1;
    const dy = Math.round((random(n + 4) - 0.5) * length * 0.16);
    const bend = Math.round((random(n + 5) - 0.5) * thickness);
    d += `M${x} ${y}q${length * 0.5} ${dy * 0.5 + bend} ${length} ${dy}l-9 ${thickness}q${-length * 0.5} ${-dy * 0.5 + bend} ${8 - length} ${-dy - thickness}Z`;
  }
  return d;
}

const washes = [marks(1300, 105, true), marks(2500, 95, true)];
const fibres = [marks(4000, 580, false), marks(9000, 720, false)];

export function Canvas({ id }: { id: string }) {
  return (
    <>
      <defs>
        <pattern id={`${id}-linen`} width="2.5" height="2.5" patternUnits="userSpaceOnUse">
          <path stroke="#fff4d5" strokeWidth=".55" d="M0 .4H2.5 M.4 1.3V2.5" />
          <path stroke="#311b32" strokeWidth=".5" d="M1.65 0V2.5 M0 1.65H1.25" />
        </pattern>
      </defs>
      <g filter="url(#brush-3)">
        <path d={washes[0]} fill="#fff5c8" opacity=".19" />
        <path d={washes[1]} fill="#923a39" opacity=".075" />
        <path d={fibres[0]} fill="#ffefbc" opacity=".18" />
        <path d={fibres[1]} fill="#602d43" opacity=".085" />
      </g>
      <rect width="800" height="450" fill={`url(#${id}-linen)`} opacity=".075" />
    </>
  );
}
