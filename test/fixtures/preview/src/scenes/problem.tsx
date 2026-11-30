import { useFrame } from "reel";

// The headline runs past the canvas's right edge: `reel check` reports
// out_of_canvas at this line, with its rect.
export function Problem() {
  const frame = useFrame();
  return (
    <div className="scene problem">
      <h2 className="headline">Rents doubled since 2015</h2>
      <p className="count">{frame}</p>
    </div>
  );
}
