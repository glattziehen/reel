import { Clip, Reel, lerp, progress, useFrame } from "reel";

// A board of icon rows that dim in turn, under a slow zoom: a pure function
// of the frame. The board is a compositor layer (`translateZ(0)`), and its
// raster depends on the frames drawn before: with every frame sampled, the
// two seek paths to a frame differed in up to 4 pixels by more than 2
// levels, at the edges of icons and glyphs, in 4 or 5 of 90 samples.
const icon = { fill: "none", strokeWidth: 1.7 } as const;

function Row({ i, opacity }: { i: number; opacity: number }) {
  const stroke = `hsl(${(i * 37) % 360} 80% 60%)`;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        fontSize: 21,
        padding: "6px 10px",
        background: "#161b22",
        borderRadius: 8,
        opacity,
      }}
    >
      <svg width="28" height="28" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" stroke={stroke} {...icon} />
        <path d="M8 12l3 3 5-6" stroke={stroke} {...icon} />
      </svg>
      <span style={{ opacity: 0.85 }}>
        Task number {i} with a longer label that wraps the row tight
      </span>
    </div>
  );
}

function Board() {
  const frame = useFrame();
  const focus = Math.floor(frame / 6) % 12;
  const dim = lerp(1, 0.3, progress(frame % 6, 0, 4));
  return (
    <div
      style={{
        height: "100%",
        display: "grid",
        placeItems: "center",
        background: "#0d1117",
        color: "#e6edf3",
      }}
    >
      <div
        style={{
          scale: lerp(0.9, 1.15, progress(frame, 0, 89)),
          translate: `${lerp(0, -37.3, progress(frame, 0, 89))}px 0`,
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 420.3px)",
            gap: 18.5,
            transform: "translateZ(0)",
          }}
        >
          {Array.from({ length: 36 }, (_, i) => (
            <Row key={i} i={i} opacity={i % 12 === focus ? 1 : dim} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip name="board" frames={90}>
        <Board />
      </Clip>
    </Reel>
  );
}
