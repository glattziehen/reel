import { Clip, Reel, caption, useFrame } from "reel";
// `reel audio --json` of whisper.cpp's jfk.wav in a 30 fps project.
import voice from "./voice.json";

// The last caption outlasts the audio by up to its read time: the clip shows it to its end.
const frames = Math.max(voice.frames, caption(voice, voice.words.at(-1)!.f0)!.end);

// A vertical short: word-by-word captions grouped by caption(), over a
// background that drifts so the picture never rests.
function Captions() {
  const frame = useFrame();
  const shown = caption(voice, frame);
  return (
    <div
      style={{
        height: "100%",
        background: `linear-gradient(${160 + frame * 0.2}deg, #1e1b4b, #0f172a)`,
      }}
    >
      {shown && (
        <p
          style={{
            position: "absolute",
            left: "12%",
            right: "12%",
            bottom: "18%",
            margin: 0,
            padding: "16px 24px",
            borderRadius: 16,
            background: "rgba(0, 0, 0, 0.75)",
            color: "white",
            fontSize: 76,
            fontWeight: 800,
            lineHeight: 1.2,
            textAlign: "center",
            overflowWrap: "anywhere",
          }}
        >
          {shown.words.map((word, i) => (
            <span key={i} style={{ color: i === shown.active ? "#facc15" : "white" }}>
              {i > 0 && " "}
              {word}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1080} height={1920} fps={30}>
      <Clip frames={frames}>
        <Captions />
      </Clip>
    </Reel>
  );
}
