import { Clip, Reel, Montage } from "reel";

// "Gone too fast" lives in a clip of 10 frames at 30 fps: brief whether the whole
// video is checked or only that scene.
const page = {
  background: "#222",
  color: "#fff",
  display: "grid",
  placeContent: "center",
} as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        <Clip name="opening" frames={60} style={page}>
          <h1 style={{ fontSize: 120 }}>Opening title</h1>
        </Clip>
        <Clip name="short" frames={10} style={page}>
          <h1 style={{ fontSize: 120 }}>Gone too fast</h1> {/* expect */}
        </Clip>
        <Clip name="closing" frames={60} style={page}>
          <h1 style={{ fontSize: 120 }}>Closing title</h1>
        </Clip>
      </Montage>
    </Reel>
  );
}
