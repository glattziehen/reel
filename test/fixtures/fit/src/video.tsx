import { Clip, Reel, Sequence, useFrame } from "reel";
import "./styles.css";

// Clips of 10 frames at 10 fps. Each text has data-fit and would spill out
// of its box at its own size; only the element marked "expect" is too long
// even at the minimum size (0.026 × 360 = 9.36 px).
const page = { background: "#000", color: "#fff", font: "48px sans-serif" };
const box = { position: "absolute", left: 120, top: 100, width: 400, height: 120 } as const;
const line = { ...box, height: 70, whiteSpace: "nowrap" } as const;
const measured = { display: "inline-block" } as const;

function Typed() {
  const text = "Words typed one letter at a time";
  const shown = text.slice(0, Math.min(text.length, 4 + useFrame() * 4));
  return (
    <div style={line} data-fit>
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
      </Sequence>
    </Reel>
  );
}
