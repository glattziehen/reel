import { Reel } from "reel";

// Flat patches, from near black to saturated, each 64 CSS px wide: the
// render's colour conversion must land on the BT.709 value of each, and a
// lossy capture must not shift them. test/render.test.ts lists their
// BT.709 values in the same order.
const PATCHES = [
  "#0d1117",
  "#202020",
  "#808080",
  "#e6edf3",
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#ffcc00",
];

export default function Video() {
  return (
    <Reel width={512} height={64} fps={30} frames={1}>
      <div style={{ display: "flex", position: "absolute", inset: 0 }}>
        {PATCHES.map((colour) => (
          <div key={colour} style={{ flex: 1, background: colour }} />
        ))}
      </div>
    </Reel>
  );
}
