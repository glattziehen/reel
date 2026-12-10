import { appear, ease, progress, useFrame } from "reel";
import { Stroke } from "../paint/stroke";

// The opening card: the name, painted underline, and what reel is for.
export function Title({ line }: { line: string }) {
  const frame = useFrame();
  return (
    <div
      className="stage"
      style={{
        display: "grid",
        placeContent: "center",
        justifyItems: "center",
        scale: 1 + frame * 0.0003,
      }}
    >
      <div style={{ position: "relative" }}>
        <Stroke
          p={progress(frame, 8, 34, ease.out)}
          color="var(--ochre)"
          width={500}
          height={64}
          style={{ left: -30, bottom: -14 }}
        />
        <h1 className="headline" style={{ ...appear(frame), position: "relative", fontSize: 240 }}>
          reel
        </h1>
      </div>
      <p className="subline" style={{ ...appear(frame, 2), fontSize: 52, marginTop: 36 }}>
        {line}
      </p>
    </div>
  );
}
