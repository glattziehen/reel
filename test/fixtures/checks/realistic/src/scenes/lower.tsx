import { ease, lerp, progress, useFrame } from "reel";

export function Lower() {
  const frame = useFrame();
  const p = progress(frame, 10, 30, ease.out);
  return (
    <>
      <div className="photo" style={{ scale: lerp(1.1, 1.2, progress(frame, 0, 120)) }} />
      <div className="lower" style={{ clipPath: `inset(0 ${lerp(100, 0, p)}% 0 0)` }}>
        <p className="name">Ada Lovelace</p>
        <p className="role">Chief engineer</p>
      </div>
    </>
  );
}
