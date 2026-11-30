import { ease, lerp, progress, useFrame } from "reel";

export function Intro() {
  const frame = useFrame();
  const p = progress(frame, 0, 20, ease.out);
  return (
    <div className="scene intro">
      <h1 style={{ opacity: p, translate: `0 ${lerp(30, 0, p)}px` }}>Costs rise</h1>
      <div className="mover" />
    </div>
  );
}
