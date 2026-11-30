import { Clip, Reel, Sequence } from "reel";

// One caption across three clips cut back to back, each rendered from the
// same JSX line: on screen for 1.8 s without a break.
const page = {
  background: "#222",
  color: "#fff",
  display: "grid",
  placeContent: "center",
} as const;

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        {[0, 1, 2].map((i) => (
          <Clip key={i} name={`part-${i}`} frames={18} style={page}>
            <h1 style={{ fontSize: 120 }}>Same caption</h1>
          </Clip>
        ))}
      </Sequence>
    </Reel>
  );
}
