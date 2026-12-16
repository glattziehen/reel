import { appear, useFrame } from "reel";

export function End() {
  const frame = useFrame();
  return (
    <div className="end">
      <p style={appear(frame - 18)}>6 days saved per release</p>
    </div>
  );
}
