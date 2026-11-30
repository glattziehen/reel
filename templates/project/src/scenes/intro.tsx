import { appear, ease, progress, useFrame } from "reel";

export function Intro() {
  const frame = useFrame();
  // Each element enters in turn; a slow push-in keeps the picture moving after they settle.
  return (
    <div className="intro" style={{ scale: 1 + frame * 0.0004 }}>
      <h1 style={appear(frame)}>Hello, reel</h1>
      <p style={appear(frame, 1)}>Every frame is a function of its number</p>
      <div
        className="line"
        style={{ ...appear(frame, 2), scale: `${progress(frame, 12, 42, ease.out)} 1` }}
      />
    </div>
  );
}
