import { progress, useFrame } from "reel";

const VALUES = [0.3, 0.5, 0.4, 0.7, 0.6, 0.9];

export function Bars() {
  const grow = progress(useFrame(), 0, 30);
  return (
    <div style={{ position: "absolute", inset: 0, background: "#0b1020" }}>
      {VALUES.map((value, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: 40 + i * 90,
            bottom: 40,
            width: 60,
            height: 240,
            transformOrigin: "bottom",
            scale: `1 ${value * grow}`,
            background: "#38bdf8",
          }}
        />
      ))}
      {VALUES.map((_, i) => (
        <span
          key={i}
          style={{
            position: "absolute",
            left: 62 + i * 90,
            top: 20,
            width: 16,
            height: 16,
            borderRadius: 8,
            background: "#fbbf24",
          }}
        />
      ))}
    </div>
  );
}
