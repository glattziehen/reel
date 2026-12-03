import { Clip, Reel, ease, lerp, progress, useFrame } from "reel";

const ITEMS = ["one", "two", "three"];

// One 60-frame clip: a title that rises in, a list revealed last item
// first, a square that overshoots its place, a slow drift, and a mark that
// leaves at frame 50; a keyed item removed from a list; a text that
// changes for one frame while its element moves.
function Scene() {
  const frame = useFrame();
  const rise = progress(frame, 0, 15, ease.out);
  const pop = progress(frame, 10, 25, ease.back);
  return (
    <div style={{ position: "absolute", inset: 0, background: "#0b1020" }}>
      <h1
        style={{
          position: "absolute",
          left: 40,
          top: lerp(80, 40, rise),
          margin: 0,
          fontSize: 40,
          color: "white",
          opacity: rise,
        }}
      >
        Title
      </h1>
      {ITEMS.map((item, i) => (
        <p
          key={item}
          style={{
            position: "absolute",
            left: 40 + i * 150,
            top: 200,
            margin: 0,
            fontSize: 24,
            color: "white",
            opacity: progress(frame, 20 + (2 - i) * 5, 30 + (2 - i) * 5),
          }}
        >
          {item}
        </p>
      ))}
      <div
        style={{
          position: "absolute",
          left: lerp(300, 500, pop),
          top: 120,
          width: 40,
          height: 40,
          background: "#38bdf8",
        }}
      />
      <span
        style={{
          position: "absolute",
          left: lerp(40, 46, progress(frame, 0, 59)),
          top: 300,
          width: 20,
          height: 20,
          background: "#fbbf24",
        }}
      />
      {frame < 50 && (
        <i
          style={{
            position: "absolute",
            left: 600,
            top: 20,
            width: 10,
            height: 10,
            background: "#f87171",
          }}
        />
      )}
      {/* Keyed: "a" leaves at frame 40; "b" stays where it is. */}
      {["a", "b"]
        .filter((key) => key !== "a" || frame < 40)
        .map((key) => (
          <b
            key={key}
            style={{
              position: "absolute",
              left: key === "a" ? 40 : 100,
              top: 250,
              width: 30,
              height: 20,
              fontSize: 12,
              color: "white",
            }}
          >
            {key}
          </b>
        ))}
      {/* Moves from frame 30 to 40, its text "B" for frame 35 alone. */}
      <u
        style={{
          position: "absolute",
          left: lerp(400, 420, progress(frame, 30, 40)),
          top: 330,
          width: 30,
          height: 20,
          fontSize: 12,
          color: "white",
        }}
      >
        {frame === 35 ? "B" : "A"}
      </u>
      {/* 10.3 px wide, a tenth of a pixel a frame until frame 5: rounded, 10, 11, 10 wide. */}
      <s
        style={{
          position: "absolute",
          left: 200 + Math.min(frame, 5) * 0.1,
          top: 20,
          width: 10.3,
          height: 10,
          background: "#a78bfa",
        }}
      />
      {/* Two alike, hidden for frames 40 to 44, back in different places. */}
      {[0, 1].map((i) => (
        <q
          key={i}
          style={{
            position: "absolute",
            left: 300 + i * 20 + (frame >= 45 ? i * 100 : 0),
            top: 330,
            width: 10,
            height: 10,
            background: "#34d399",
            display: frame >= 40 && frame < 45 ? "none" : "block",
          }}
        />
      ))}
      {/* A new node every frame, in the same place. */}
      <em
        key={frame}
        style={{
          position: "absolute",
          left: 560,
          top: 300,
          width: 10,
          height: 10,
          background: "#fff",
        }}
      />
    </div>
  );
}

export default function Video() {
  return (
    <Reel width={640} height={360} fps={30}>
      <Clip name="intro" frames={60}>
        <Scene />
      </Clip>
    </Reel>
  );
}
