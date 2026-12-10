import { appear, ease, lerp, progress, useFrame } from "reel";
import { Sunrise } from "../paint/sunrise";
import { Wash } from "../paint/wash";

// Long enough for the sun to settle and be seen before the outro fades in.
export const RENDER_FRAMES = 210;

const SAMPLES = [0, 15, 30, 45, 60];
const STRIP = { left: 860, top: 330, width: 168, height: 105, gap: 20 };
const SCREEN = { left: 860, top: 150, width: 920, height: 575 };

// Frames of the sunrise are captured one by one, then join into the video,
// which plays.
export function Render() {
  const frame = useFrame();
  const join = progress(frame, 70, 100, ease.inOut);
  const play = progress(frame, 100, 150, ease.inOut);
  return (
    <>
      {SAMPLES.map((sample, i) => {
        const left = lerp(STRIP.left + i * (STRIP.width + STRIP.gap), SCREEN.left, join);
        const top = lerp(STRIP.top, SCREEN.top, join);
        const width = lerp(STRIP.width, SCREEN.width, join);
        const height = lerp(STRIP.height, SCREEN.height, join);
        const last = i === SAMPLES.length - 1;
        // Once joined, the top frame plays the whole sunrise.
        const t = last && join === 1 ? play : sample / 60;
        return (
          <div
            key={sample}
            style={{ ...appear(frame - 6, i), position: "absolute", left, top, width }}
          >
            <Wash
              color="var(--paper-light)"
              seed={(i % 3) + 1}
              style={{ position: "relative", width, height, padding: 8, boxSizing: "border-box" }}
            >
              <Sunrise t={t} />
            </Wash>
            <p
              className="mono"
              style={{
                margin: "14px 0 0",
                fontSize: 24,
                color: "var(--ink-soft)",
                opacity: 1 - join,
              }}
            >
              f{sample}
            </p>
          </div>
        );
      })}
      <p
        className="mono"
        style={{
          ...appear(frame - 100),
          position: "absolute",
          left: SCREEN.left,
          top: SCREEN.top + SCREEN.height + 36,
          margin: 0,
          fontSize: 30,
        }}
      >
        <span style={{ color: "var(--teal)" }}>▶</span> render.mp4
      </p>
    </>
  );
}
