import type { CSSProperties, ReactNode } from "react";

type Props = {
  color: string;
  seed?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
};

// A block of colour laid down with a brush: a solid core, and dry streaks
// where the brush runs out at the edges. Only the paint is filtered, so the
// content on top stays sharp.
export function Wash({ color, seed = 1, className, style, children }: Props) {
  return (
    <div className={className} style={{ position: "absolute", ...style }}>
      <svg
        width="100%"
        height="100%"
        style={{ position: "absolute", inset: 0, overflow: "visible" }}
        aria-hidden
      >
        <rect
          x="-10"
          y="-4"
          width="calc(100% + 20px)"
          height="calc(100% + 8px)"
          fill={color}
          filter={`url(#brush-${seed})`}
        />
        <rect
          x="10"
          y="10"
          width="calc(100% - 20px)"
          height="calc(100% - 20px)"
          fill={color}
          filter={`url(#edge-${seed})`}
        />
      </svg>
      <div style={{ position: "relative", height: "100%" }}>{children}</div>
    </div>
  );
}
