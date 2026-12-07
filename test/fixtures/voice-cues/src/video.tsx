import { Clip, Reel, Sequence, appear, cue, fade, useFrame } from "reel";
import first from "./voice/01.json";
import second from "./voice/02.json";

// Each scene lasts its line plus a pause before (0.3 s) and after (0.9 s), longer than the fade.
const LEAD = 9;
const TAIL = 27;

function Scene({ heading, line, at }: { heading: string; line: string; at: number }) {
  const frame = useFrame();
  return (
    <div
      style={{
        height: "100%",
        display: "grid",
        placeContent: "center",
        gap: 32,
        textAlign: "center",
        background: "#0f172a",
        color: "white",
        scale: 1 + frame * 0.0004,
      }}
    >
      <h1 style={{ ...appear(frame), fontSize: 140, margin: 0 }}>{heading}</h1>
      <p style={{ ...appear(frame - at), fontSize: 64, margin: 0 }}>{line}</p>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="frame" frames={LEAD + first.frames + TAIL}>
          <Clip start={LEAD} frames={first.frames}>
            <audio src="/voice/01.mp3" />
          </Clip>
          <Scene heading="One frame" line="Then the next" at={LEAD + cue(first, "next one")} />
        </Clip>
        <Clip name="country" frames={LEAD + second.frames + TAIL} enter={fade()}>
          <Clip start={LEAD} frames={second.frames}>
            <audio src="/voice/02.mp3" />
          </Clip>
          <Scene heading="Ask not" line="What you can do" at={LEAD + cue(second, "ask", 2)} />
        </Clip>
      </Sequence>
    </Reel>
  );
}
