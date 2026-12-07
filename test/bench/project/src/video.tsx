import { Clip, Reel, Sequence, appear, ease, fade, lerp, progress, useFrame, zoom } from "reel";
// Written by test/bench/setup.ts: a 12 s 1920×1080 screen recording of a
// dashboard, and a narrated line.
import demo from "./demo.mp4";
import voice from "./voice.mp3";
import "./styles.css";

// A narrated product video as agents write them: title cards with a slow
// push-in, screen recordings timed to narration with a zoom, text, a voice.
function Title({ heading, line }: { heading: string; line: string }) {
  const frame = useFrame();
  return (
    <div className="card" style={{ scale: 1 + frame * 0.0004 }}>
      <h1 style={appear(frame)}>{heading}</h1>
      <p style={appear(frame, 1)}>{line}</p>
      <audio src={voice} />
    </div>
  );
}

function Demo({
  from,
  frames,
  region,
}: {
  from: number;
  frames: number;
  region: [number, number, number, number];
}) {
  const frame = useFrame();
  const p = progress(frame, frames * 0.55, frames * 0.65, ease.inOut);
  const out = progress(frame, frames * 0.85, frames * 0.95, ease.inOut);
  return (
    <div className="demo">
      <video
        src={`${demo}#t=${from},12`}
        data-speed="fit"
        muted
        style={{ objectViewBox: zoom(region, p * (1 - out)) }}
      />
      <div className="lower" style={appear(frame - 15)}>
        Ask a question, get the numbers
      </div>
      <audio src={voice} />
    </div>
  );
}

function Points() {
  const frame = useFrame();
  const items = [
    "Type a question in plain words",
    "Results fill in as they arrive",
    "Every number links to its source",
  ];
  return (
    <div className="card" style={{ scale: 1 + frame * 0.0003 }}>
      <h2 style={appear(frame)}>How it works</h2>
      <ul>
        {items.map((item, i) => (
          <li key={item} style={appear(frame - 20, i)}>
            {item}
          </li>
        ))}
      </ul>
      <audio src={voice} />
    </div>
  );
}

function Features() {
  const frame = useFrame();
  const names = ["Sources", "Questions", "Alerts", "Sharing", "History", "Access"];
  return (
    <div className="features">
      {names.map((name, i) => (
        <div
          key={name}
          className="feature"
          style={{
            ...appear(frame, i),
            background: `linear-gradient(${lerp(120, 240, progress(frame, 0, 450))}deg, #4f46e5, #0ea5e9)`,
          }}
        >
          {name}
        </div>
      ))}
      <audio src={voice} />
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="title" frames={150}>
          <Title heading="Northwind BI" line="Answers from your data in seconds" />
        </Clip>
        <Clip name="demo-ask" frames={750} enter={fade()}>
          <Demo from={0} frames={750} region={[700, 180, 960, 540]} />
        </Clip>
        <Clip name="points" frames={300} enter={fade()}>
          <Points />
        </Clip>
        <Clip name="demo-results" frames={900} enter={fade()}>
          <Demo from={4} frames={900} region={[880, 330, 960, 540]} />
        </Clip>
        <Clip name="features" frames={450} enter={fade()}>
          <Features />
        </Clip>
        <Clip name="end" frames={150} enter={fade()}>
          <Title heading="Try it today" line="northwind.example" />
        </Clip>
      </Sequence>
    </Reel>
  );
}
