import { Clip, Reel, Sequence, lerp, progress, useFrame } from "reel";

// A caption slides to the centre in the first clip and stays there in the
// next, cut back to back: one line, on screen for 1.2 s.
const page = {
  background: "#222",
  color: "#fff",
  display: "grid",
  placeContent: "center",
} as const;

function Caption({ moves }: { moves: boolean }) {
  const shift = moves ? lerp(-300, 0, progress(useFrame(), 0, 12)) : 0;
  return <h1 style={{ fontSize: 120, translate: `${shift}px 0` }}>Two words</h1>;
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        {[true, false].map((moves) => (
          <Clip key={String(moves)} frames={18} style={page}>
            <Caption moves={moves} />
          </Clip>
        ))}
      </Sequence>
    </Reel>
  );
}
