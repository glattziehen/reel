import { appear, ease, lerp, progress, useFrame } from "reel";
import { Sunrise } from "../paint/sunrise";

export const RENDER_FRAMES = 300;

export function Render() {
  const frame = useFrame();
  const join = progress(frame, 93, 143, ease.inOut);
  const play = progress(frame, 143, 203);
  const end = progress(frame, 217, 248, ease.inOut);
  return (
    <>
      <div
        style={{
          position: "absolute",
          top: 240,
          width: "100%",
          textAlign: "center",
          opacity: 1 - join,
        }}
      >
        <div className="mono" style={appear(frame)}>
          npx reel render
        </div>
        <h2 className="headline" style={appear(frame, 1)}>
          Frame by frame.
        </h2>
      </div>
      {[0, 15, 30, 45, 60].map((sample, i) => {
        if (join === 1 && i > 0) return null;
        const width = lerp(336, 1920, join);
        // Each painting hides all but the right edge of the next. Clip before
        // rasterizing so Chromium never has to paint five full-screen filters.
        const visible = i === 0 ? width : Math.min(width, 356 * (1 - join) + 2);
        return (
          <div
            key={sample}
            style={{
              ...appear(frame - 12, i * 1.5),
              position: "absolute",
              left: lerp(80 + i * 356, 0, join),
              top: lerp(498, 0, join),
              width,
              height: (width * 9) / 16,
              zIndex: 5 - i,
            }}
          >
            <div
              style={{
                position: "absolute",
                right: 0,
                width: visible,
                height: "100%",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: 0,
                  width: 1920,
                  height: 1080,
                  transformOrigin: "right top",
                  transform: `scale(${width / 1920})`,
                }}
              >
                <Sunrise
                  id={`sky${i}`}
                  t={i === 0 ? play : sample / 60}
                  drift={i === 0 ? progress(frame, 143, 300) : sample / 157}
                />
              </div>
            </div>
            {join < 0.5 && (
              <div
                className="mono"
                style={{ position: "absolute", top: "100%", marginTop: 20, opacity: 1 - join * 2 }}
              >
                f{String(sample).padStart(2, "0")}
              </div>
            )}
          </div>
        );
      })}
      <Brand opacity={end} />
    </>
  );
}

export function Brand({ opacity = 1, opening = false }: { opacity?: number; opening?: boolean }) {
  return (
    <div
      style={{
        position: "absolute",
        left: 130,
        top: 86,
        zIndex: 6,
        opacity,
        translate: `0 ${(1 - opacity) * 34}px`,
      }}
    >
      <h1 className="headline" style={{ fontSize: 265, letterSpacing: "-.065em" }}>
        reel
      </h1>
      <div style={{ fontSize: 48, marginTop: 22 }}>
        {opening ? "Put your agent in the director’s chair." : "Write. Check. Render."}
      </div>
    </div>
  );
}
