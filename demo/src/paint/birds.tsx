import { random } from "reel";
import { flock } from "./flock";

export function Birds({ t, count }: { t: number; count: number }) {
  if (count === 100) return <Flock frame={0} />;
  return (
    <g className="birds" fill="#202238" pointerEvents="bounding-box">
      {[0, 1, 2].map((i) => {
        const wing =
          6 +
          9 *
            Math.cos(t * (32 + (0.38 + random(i + 53) * 0.64) * 10) + random(i + 81) * Math.PI * 2);
        return (
          <path
            key={i}
            pointerEvents="none"
            transform={`translate(${430 - i * 51 - 185 * t} ${89 + i * 22 + 9 * Math.sin(t * 6 + i * 3)}) scale(${1.38 - i * 0.14})`}
            d={`M-13 ${-wing} Q-6 -4 0 1 Q6 -4 13 ${-wing} Q6 0 0 3 Q-6 0 -13 ${-wing}`}
          />
        );
      })}
    </g>
  );
}

export function Flock({ frame }: { frame: number }) {
  const turn = Math.max(0, frame - 44);
  const speed = 1.95 + 0.072 * turn;
  const distance = 1.95 * frame + 0.036 * turn ** 2;
  return (
    <g className="birds" fill="#202238" pointerEvents="bounding-box">
      {flock[frame].map(({ x, y, z, size, phase, vx, vy }, i) => {
        const perspective = 330 / (330 - z);
        const left = 420 + x * perspective - distance * (0.85 + 0.15 * perspective);
        const top = 115 + y * perspective - 0.22 * turn;
        const bank = Math.atan2(-vy, speed - vx) * 32;
        const scale = size * perspective * (1 + turn * 0.005);
        const beat = frame * (0.52 - 0.16 * size) + phase;
        const wing = 5 + 9 * Math.sin(beat) * (0.7 + 0.3 * Math.sin(phase + frame * 0.1));
        const elbow = 2 + wing * 0.34;
        return (
          <path
            key={i}
            pointerEvents="none"
            opacity={Math.min(1, 0.35 + 0.6 * perspective)}
            transform={`translate(${left} ${top}) rotate(${bank}) scale(${scale})`}
            d={`M-13 ${-wing} Q-6 ${-elbow} 0 1 Q6 ${-elbow} 13 ${-wing} Q6 ${3 - elbow} 0 3 Q-6 ${3 - elbow} -13 ${-wing}`}
          />
        );
      })}
    </g>
  );
}
