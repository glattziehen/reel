import { ease, progress, useFrame } from "reel";

export function Intro() {
  const frame = useFrame();
  return (
    <div className="intro">
      <h1>Time to ship</h1>
      {["Before", "After"].map((label, i) => {
        const days = i === 0 ? 8 : 2;
        const p = progress(frame, i * 24, i * 24 + 36, ease.out);
        return (
          <div className="row" key={label}>
            <span>{label}</span>
            <div className="track">
              <div className="bar" style={{ width: (100 * days * p) / 8 + "%" }} />
            </div>
            <strong style={{ opacity: p }}>{days} days</strong>
          </div>
        );
      })}
    </div>
  );
}
