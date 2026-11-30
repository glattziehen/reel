import { ease, lerp, progress, useFrame } from "reel";

const TITLE = "Launch day";

export function Title() {
  const frame = useFrame();
  const sub = progress(frame, 30, 50, ease.out);
  return (
    <div
      className="card"
      style={{ position: "absolute", inset: 0, scale: lerp(1, 1.05, progress(frame, 0, 150)) }}
    >
      <h1>
        {[...TITLE].map((letter, i) => {
          const p = progress(frame, i * 2, i * 2 + 15, ease.back);
          return (
            <span
              key={i}
              className="letter"
              style={{ opacity: Math.min(1, p), translate: `0 ${lerp(60, 0, p)}px` }}
            >
              {letter === " " ? " " : letter}
            </span>
          );
        })}
      </h1>
      <p style={{ opacity: sub, translate: `0 ${lerp(20, 0, sub)}px` }}>Everything ships at noon</p>
      <div className="spinner" />
    </div>
  );
}
