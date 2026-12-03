import { ease, lerp, progress, useFrame, useReel } from "reel";

/** The content both videos show, laid out for the canvas it is in. */
export function Card({ title }: { title: string }) {
  const frame = useFrame();
  const { width, height } = useReel();
  const p = progress(frame, 0, 10, ease.out);
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: "#f4efe6",
        display: "grid",
        placeItems: "center",
      }}
    >
      <h1
        style={{
          margin: 0,
          fontFamily: "sans-serif",
          fontSize: Math.min(width, height) / 6,
          color: "#1f2937",
          opacity: lerp(0.4, 1, p),
          translate: `0 ${lerp(20, 0, p)}px`,
        }}
      >
        {title}
      </h1>
    </div>
  );
}
