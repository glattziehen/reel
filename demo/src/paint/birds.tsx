import { random } from "reel";

// Keep a little space between neighbours, with more birds near the spine of the flock.
const flock = Array.from({ length: 100 }, (_, i) => {
  const column = i % 25;
  const row = Math.floor(i / 25);
  return {
    x: 118 + column * 24 + random(i + 21) * 13,
    y: (row - 1.5) * (12 + random(column) * 10) + random(i + 170) * 10,
    size: 0.38 + random(i + 53) * 0.64,
    phase: random(i + 81) * Math.PI * 2,
  };
});

export function Birds({ t, count, flight = 0 }: { t: number; count: number; flight?: number }) {
  return (
    <g className="birds" fill="#202238" pointerEvents="bounding-box">
      {flock.slice(0, count).map(({ x, y, size, phase }, i) => {
        const trio = count === 3;
        const left = trio
          ? 430 - i * 51 - 185 * t
          : x - 245 * (t - 0.6) + 360 * Math.max(0, 1 - t / 0.6) ** 2;
        const top = trio
          ? 89 + i * 22 + 9 * Math.sin(t * 6 + i * 3)
          : 110 + y + 43 * Math.sin(left / 97 + t * 3) + 8 * Math.sin(t * 7 + phase);
        const wing = (trio ? 6 : 5) + 9 * Math.cos((t + flight / 179) * (32 + size * 10) + phase);
        // The near birds overtake the flock as it banks out of the picture.
        const distance = flight * (1.4 + flight * 0.047) * (0.86 + size * 0.35);
        const rise = flight * (size * 2.7 - 1.6) + Math.sin(distance / 140) * 46;
        const zoom = 1 + flight * 0.016 * size;
        const bank = Math.sin(distance / 130) * 15;
        return (
          <path
            key={i}
            pointerEvents="none"
            transform={`translate(${left - distance} ${top - rise}) rotate(${bank}) scale(${trio ? 1.38 - i * 0.14 : size * zoom})`}
            d={`M-13 ${-wing} Q-6 -4 0 1 Q6 -4 13 ${-wing} Q6 0 0 3 Q-6 0 -13 ${-wing}`}
          />
        );
      })}
    </g>
  );
}
