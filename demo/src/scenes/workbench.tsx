import { appear, ease, progress, useFrame } from "reel";
import { Sunrise } from "../paint/sunrise";
import { BEFORE, FIXED_LINE, Typed, length } from "./code";

const FINDING = 5;
const CHANGED = 2;

export function Workbench() {
  const frame = useFrame();
  const check = progress(frame, 127, 148, ease.inOut);
  const strike = progress(frame, 237, 251, ease.out);
  const close = progress(frame, 255, 269, ease.inOut);
  const erase = progress(frame, 267, 279);
  const type = progress(frame, 280, 315);
  const done = progress(frame, 318, 336);
  const focus = check - done;
  let budget = progress(frame, 10, 106) * BEFORE.reduce((n, line) => n + length(line), 0);
  return (
    <>
      <div style={{ position: "absolute", left: 106, top: 178, width: 1060 }}>
        <div
          className="mono"
          style={{
            ...appear(frame),
            borderBottom: "2px solid #cfc2af",
            paddingBottom: 26,
            marginBottom: 40,
          }}
        >
          sunrise.tsx
        </div>
        {BEFORE.map((line, i) => {
          const chars = Math.min(length(line), Math.max(0, budget));
          budget -= length(line);
          const changed = i === CHANGED;
          const finding = i === FINDING;
          const active = finding ? check : changed ? close : 0;
          return (
            <div
              key={i}
              className="mono"
              style={{
                position: "relative",
                height: 66 * (finding ? 1 - close : 1),
                lineHeight: "66px",
                fontSize: 33,
                whiteSpace: "pre",
                opacity: finding ? 1 - close : 1 - focus * (1 - active) * 0.58,
              }}
            >
              <span style={{ color: "#a49987", display: "inline-block", width: 76 }}>
                {i + 1 - (i > FINDING && close === 1 ? 1 : 0)}
              </span>
              {changed && type > 0 ? (
                <Typed line={FIXED_LINE} chars={Math.round(type * length(FIXED_LINE))} />
              ) : (
                <Typed line={line} chars={Math.round(chars * (changed ? 1 - erase : 1))} />
              )}
              {finding && (
                <svg width="570" height="70" style={{ position: "absolute", left: 146, top: 0 }}>
                  <path
                    d="M5 59 Q240 51 558 59"
                    stroke="#c34d30"
                    strokeWidth="4"
                    fill="none"
                    pathLength="1"
                    strokeDasharray={`${check} 1`}
                  />
                  <path
                    d="M3 38 L553 30"
                    stroke="#993821"
                    strokeWidth="5"
                    pathLength="1"
                    strokeDasharray={`${strike} 1`}
                  />
                </svg>
              )}
            </div>
          );
        })}
      </div>
      <div
        style={{
          position: "absolute",
          left: 1240,
          width: 580,
          top: 188,
          opacity: Math.max(0, 1 - 2 * focus),
        }}
      >
        <div style={{ width: 506, height: 506, clipPath: "circle(49%)", margin: "auto" }}>
          <div style={{ width: 900, height: 506, marginLeft: -360 }}>
            <Sunrise id="study" t={progress(frame, 338, 398)} drift={frame / 400} />
          </div>
        </div>
        <div style={{ textAlign: "center", marginTop: 44 }}>
          <h2 className="headline" style={{ fontSize: 68 }}>
            {frame < 230 ? "The agent writes" : "Checks pass."}
          </h2>
          <div style={{ fontSize: 46, fontStyle: "italic", color: "var(--teal)" }}>
            {frame < 230 ? "a sunrise in React." : "Ready to render."}
          </div>
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          left: 1230,
          width: 595,
          top: 282,
          opacity: Math.max(0, 2 * focus - 1),
          translate: `${(1 - focus) * 32}px 0`,
        }}
      >
        <div className="mono">npx reel check</div>
        <h2 className="headline" style={{ fontSize: 76, marginTop: 40 }}>
          The sun runs
          <br />
          on a <em>clock.</em>
        </h2>
        <p style={{ fontSize: 42, lineHeight: 1.28, marginTop: 36 }}>
          Use the frame number
          <br />
          to set its position.
        </p>
        <div className="mono" style={{ color: "var(--terracotta)" }}>
          css_transition · line 6
        </div>
      </div>
    </>
  );
}
