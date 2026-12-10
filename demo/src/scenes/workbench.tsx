import { appear, ease, lerp, progress, useFrame } from "reel";
import { Stroke } from "../paint/stroke";
import { Wash } from "../paint/wash";
import { BEFORE, FIXED_LINE, Typed, length } from "./code";

// Frames of the workbench clip at which each step begins; the captions'
// montage in video.tsx follows the same steps.
export const STEPS = { write: 0, check: 200, fix: 382 };

const LINE = 44;
const PAD = 44;
const GUTTER = 56;
const FINDING = 5; // index of the line reel points at (line 6)
const CHANGED = 2; // index of the line the fix rewrites (line 3)

const CHECK_OUTPUT = [
  "1 error · 7 frames sampled",
  "error css_transition (sunrise.tsx:6)",
  "  translate 2s animates on the wall clock,",
  "  not on the frame",
  "  fix: compute the value from useFrame()",
];

// The code card and the terminal under it, through write, check and fix.
export function Workbench() {
  const frame = useFrame();
  const check = frame - STEPS.check;
  const fix = frame - STEPS.fix;

  // Write: the component is typed out line by line.
  let budget = lerp(
    0,
    BEFORE.reduce((sum, line) => sum + length(line), 0),
    progress(frame, 20, 150),
  );
  // Fix: line 3 is erased and retyped, line 6 is struck through and closes up.
  const erased = progress(fix, 50, 62);
  const retyped = progress(fix, 66, 96);
  const struck = progress(fix, 12, 28, ease.out);
  const closed = progress(fix, 32, 48, ease.inOut);

  const lines = BEFORE.map((line, i) => {
    const typed = Math.min(length(line), Math.max(0, budget));
    budget -= length(line);
    if (i === CHANGED && retyped > 0) {
      return <Typed line={FIXED_LINE} chars={Math.round(retyped * length(FIXED_LINE))} />;
    }
    if (i === CHANGED) return <Typed line={line} chars={Math.round(typed * (1 - erased))} />;
    return <Typed line={line} chars={Math.round(typed)} />;
  });

  // The terminal runs `reel check` once in the check step and again after the fix.
  const rerun = fix >= 100;
  const run = rerun ? fix - 100 : check - 14;
  const command = "$ npx reel check";
  const output = rerun ? ["No findings · 7 frames sampled  ✓"] : CHECK_OUTPUT;

  return (
    <>
      <Wash
        color="var(--paper-light)"
        seed={1}
        style={{ ...appear(frame, 1), left: 840, top: 140, width: 960, height: 480 }}
      >
        <div
          className="mono"
          style={{ padding: PAD, fontSize: 27, lineHeight: `${LINE}px`, whiteSpace: "pre" }}
        >
          {lines.map((line, i) => {
            const gone = i === FINDING ? closed : 0;
            return (
              <div
                key={i}
                style={{ position: "relative", height: LINE * (1 - gone), opacity: 1 - gone }}
              >
                {i === FINDING && (
                  <>
                    <Stroke
                      p={progress(check, 62, 84, ease.out)}
                      color="var(--terracotta)"
                      width={560}
                      height={LINE + 16}
                      style={{ left: GUTTER - 18, top: -8, opacity: 0.35 }}
                    />
                    <Stroke
                      p={struck}
                      color="var(--ink)"
                      width={540}
                      height={8}
                      seed={3}
                      style={{ left: GUTTER - 8, top: LINE / 2 - 4, zIndex: 1 }}
                    />
                  </>
                )}
                <span
                  style={{
                    position: "relative",
                    display: "inline-block",
                    width: GUTTER,
                    color: "var(--ink-soft)",
                    opacity: 0.5,
                  }}
                >
                  {i > FINDING && closed === 1 ? i : i + 1}
                </span>
                <span style={{ position: "relative" }}>{line}</span>
              </div>
            );
          })}
        </div>
      </Wash>

      <Wash
        color="var(--ink)"
        seed={2}
        style={{ ...appear(check), left: 900, top: 660, width: 900, height: 300 }}
      >
        <div
          className="mono"
          style={{
            padding: "36px 44px",
            fontSize: 25,
            lineHeight: "38px",
            whiteSpace: "pre",
            color: "var(--paper-light)",
          }}
        >
          <div>{command.slice(0, Math.round(lerp(0, command.length, progress(run, 0, 20))))}</div>
          {run >= 30 &&
            output.map((text, i) => (
              <div
                key={`${rerun}${i}`}
                style={{
                  ...appear(run - 30, i),
                  color: i === 1 && !rerun ? "#f08a68" : rerun ? "#a9d6b5" : undefined,
                }}
              >
                {text}
              </div>
            ))}
        </div>
      </Wash>
    </>
  );
}
