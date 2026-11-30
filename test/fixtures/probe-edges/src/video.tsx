import { Clip, Reel, Sequence, wipe } from "reel";

// "in" wipes over "out" on frames 20-29: on frame 20 it is entirely clipped.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="out" frames={30}>
          <div style={{ position: "absolute", inset: 0, background: "#dc2626" }} />
          <div style={{ display: "contents" }}>
            <span style={{ position: "absolute", top: 10, left: 10 }}>Visible</span>
            <span>Boxless parent</span>
          </div>
          <p
            style={{
              position: "absolute",
              top: 40,
              width: 80,
              margin: 0,
              overflow: "hidden",
              whiteSpace: "nowrap",
            }}
          >
            <span>Shown</span>
            <span style={{ marginLeft: 200 }}>Clipped</span>
          </p>
          {/* Clipped to nothing; and halved by scale, which leaves a 5 px square. */}
          <div
            data-case="none"
            style={{
              position: "absolute",
              top: 100,
              left: 10,
              width: 40,
              height: 40,
              background: "#000",
              clipPath: "inset(calc(50% + 1px))",
            }}
          />
          <div
            data-case="scaled"
            style={{
              position: "absolute",
              top: 100,
              left: 100,
              width: 40,
              height: 40,
              background: "#000",
              scale: 0.5,
              clipPath: "inset(15px)",
            }}
          />
        </Clip>
        <Clip name="in" frames={30} enter={wipe(10)}>
          <p style={{ margin: 0, padding: 20, background: "#2563eb" }}>Wiped in</p>
        </Clip>
      </Sequence>
    </Reel>
  );
}
