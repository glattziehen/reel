import { Clip, Reel, Sequence, slide } from "reel";

// During each slide two of the clips' headings show at once: the incoming one
// is the line's second element there and its first after.
const words = ["One", "Two", "Three"];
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
        {words.map((word, i) => (
          <Clip
            key={word}
            name={word}
            frames={30}
            enter={i > 0 ? slide(10) : undefined}
            style={page}
          >
            <h1 style={{ fontSize: 120 }}>{word}</h1>
          </Clip>
        ))}
      </Sequence>
    </Reel>
  );
}
