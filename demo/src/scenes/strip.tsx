import { ease, lerp, progress, useFrame } from "reel";
import { Sunrise } from "../paint/sunrise";

export function Strip() {
  const f = useFrame();
  const join = progress(f, 95, 137, ease.inOut);
  const caption = progress(f, 0, 16) - progress(f, 95, 111);
  const enter = progress(f, 0, 49, ease.out);
  const pitch = 206;
  return (
    <>
      <h2 className="principle" style={{ opacity: caption }}>
        That code draws each frame <b>from its number.</b>
      </h2>
      <div
        className="film"
        style={{ opacity: 1 - progress(f, 95, 115), left: lerp(1920, 20, enter) }}
      >
        {Array.from({ length: 47 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      {Array.from({ length: 9 }, (_, i) => {
        const offset = i - 4;
        const frame = 90 + offset * 22;
        const width = offset === 0 ? lerp(194, 1164.8, join) : 194;
        const x = lerp(960 + offset * pitch + 1900 * (1 - enter), 1256.4, join);
        if (x - width / 2 >= 1920) return null;
        return (
          <div
            key={i}
            className="still"
            style={{
              left: x - width / 2,
              top: lerp(591, 539.6, join) - (width * 9) / 32,
              width,
              height: (width * 9) / 16,
              opacity: offset === 0 ? 1 : 1 - progress(f, 110, 117),
              zIndex: 5 - Math.abs(offset),
            }}
          >
            <div style={{ height: "100%", overflow: "hidden", borderRadius: lerp(3, 22, join) }}>
              <Sunrise id={`sky-${i}`} count={3} t={frame / 179} />
            </div>
            <code style={{ opacity: caption }}>f{String(frame).padStart(3, "0")}</code>
          </div>
        );
      })}
    </>
  );
}
