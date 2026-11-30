import { lerp, progress, useFrame } from "reel";
import { theme } from "../theme";

export function Intro() {
  const p = progress(useFrame(), 0, 10);
  return (
    <div style={{ position: "absolute", inset: 0, background: "#1e293b" }}>
      <h1 style={{ margin: 24, color: theme.ink, translate: `${lerp(-40, 0, p)}px 0` }}>Intro</h1>
    </div>
  );
}
