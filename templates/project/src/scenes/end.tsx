import { appear, useFrame } from "reel";

export function End() {
  const frame = useFrame();
  return (
    <div className="end" style={{ scale: 1 + frame * 0.0004 }}>
      <p style={appear(frame)}>Made with reel</p>
    </div>
  );
}
