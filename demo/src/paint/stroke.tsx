import type { CSSProperties } from "react";

type Props = {
  // How much of the stroke is painted, 0 to 1: it is drawn from left to right.
  p: number;
  color: string;
  width: number;
  height: number;
  seed?: number;
  style?: CSSProperties;
};

// One loaded-brush swipe, slightly bowed, as under a word or across a line.
export function Stroke({ p, color, width, height, seed = 2, style }: Props) {
  // A round cap would leave a dot where nothing is painted yet.
  if (p <= 0) return null;
  const mid = height / 2;
  return (
    <svg
      width={width}
      height={height}
      style={{ position: "absolute", overflow: "visible", ...style }}
      aria-hidden
    >
      <path
        d={`M ${height / 2} ${mid + 4} Q ${width / 2} ${mid - 8} ${width - height / 2} ${mid}`}
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset={1 - p}
        stroke={color}
        strokeWidth={height * 0.8}
        strokeLinecap="round"
        fill="none"
        filter={`url(#brush-${seed})`}
      />
    </svg>
  );
}
