import { useLayoutEffect, useRef } from "react";
import { Clip, Reel, Sequence, useFrame } from "reel";
import "./styles.css";

// Clips of 10 frames at 10 fps. Each text has data-fit and, but for "short"
// and "image", would spill out of its box at its own size; only the
// elements marked "expect" are too long even at the minimum size
// (0.026 × 360 = 9.36 px) or, in "tiny", at their own smaller size.

declare global {
  interface Window {
    /** The typed line's font size as React's commit sees it, for the test. */
    typedSize?: string;
  }
}
const page = { background: "#000", color: "#fff", font: "48px sans-serif" };
const box = { position: "absolute", left: 120, top: 100, width: 400, height: 120 } as const;
const line = { ...box, height: 70, whiteSpace: "nowrap" } as const;
const measured = { display: "inline-block" } as const;

function Toggled() {
  // data-fit only on the clip's first half; then the text spills, as allowed.
  const fit = useFrame() < 5 ? { "data-fit": "" } : {};
  return (
    <div style={line} {...fit} data-case="toggled" data-allow-overflow>
      <span style={measured}>One line of words that is too wide</span>
    </div>
  );
}

function Typed() {
  const text = "Words typed one letter at a time";
  const shown = text.slice(0, Math.min(text.length, 4 + useFrame() * 4));
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    window.typedSize = getComputedStyle(element.current!).fontSize;
  });
  return (
    <div ref={element} style={line} data-fit>
      <span style={measured}>{shown}</span>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Sequence>
        <Clip name="wrap" frames={10} style={page}>
          <p style={{ ...box, margin: 0 }} data-fit>
            A sentence long enough to need four lines at the size its author gave it
          </p>
        </Clip>
        <Clip name="line" frames={10} style={page}>
          <div style={line} data-fit>
            <span style={measured}>One line of words that is too wide</span>
          </div>
        </Clip>
        <Clip name="font" frames={10} style={{ ...page, fontFamily: "Inter" }}>
          <div style={line} data-fit>
            <span style={measured}>One line of words that is too wide</span>
          </div>
        </Clip>
        <Clip name="short" frames={10} style={page}>
          <div style={line} data-fit>
            <span style={measured}>Fits</span>
          </div>
        </Clip>
        <Clip name="typed" frames={10} style={page}>
          <Typed />
        </Clip>
        <Clip name="floor" frames={10} style={page}>
          <div /* expect */ style={{ ...line, width: 60 }} data-fit>
            Far too many words for a box this narrow, at any readable size
          </div>
        </Clip>
        <Clip name="tiny" frames={10} style={page}>
          <div /* expect */ style={{ ...line, width: 60, fontSize: 8 }} data-fit>
            Words set smaller than the minimum
          </div>
        </Clip>
        <Clip name="image" frames={10} style={page}>
          {/* The picture spills, not the label: the label keeps its size. */}
          <div style={line} data-fit>
            <span style={measured}>Fits</span>
            <svg width={440} height={40} style={{ display: "block" }}>
              <rect width={440} height={40} fill="#38bdf8" />
            </svg>
          </div>
        </Clip>
        <Clip name="animated" frames={10} style={page}>
          <div className="grow" style={line} data-fit>
            <span style={measured}>One line of words that is too wide</span>
          </div>
        </Clip>
        <Clip name="toggled" frames={10} style={page}>
          <Toggled />
        </Clip>
        <Clip name="tight" frames={10} style={page}>
          {/* Tight leading: the font's ascent and descent reach past the line box, not the box. */}
          <div style={{ ...box, width: 180, height: 80, lineHeight: 0.9 }} data-fit>
            Short
          </div>
        </Clip>
      </Sequence>
    </Reel>
  );
}
