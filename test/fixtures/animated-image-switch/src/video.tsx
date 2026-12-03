import { Reel, useFrame } from "reel";

const box = { position: "absolute", top: 0, width: 32, height: 36 } as const;

// The test writes public/a.gif (red 1 s, lime 1 s), public/b.gif (blue 1 s,
// yellow 1 s) and public/b2x.gif, b.gif at 16×16.
function Switch() {
  return <img src={useFrame() < 5 ? "/a.gif" : "/b.gif"} alt="" style={{ ...box, left: 0 }} />;
}

// The same file at 1x, 16×16, then from frame 5 at 2x, 8×8.
function Density() {
  return (
    <img
      srcSet={useFrame() < 5 ? "/b2x.gif 1x" : "/b2x.gif 2x"}
      alt=""
      style={{ position: "absolute", left: 0, top: 18 }}
    />
  );
}

export default function Video() {
  return (
    <Reel width={96} height={36} fps={10} frames={10}>
      <Switch />
      <picture>
        <source srcSet="/b.gif" />
        <img src="/a.gif" alt="" style={{ ...box, left: 32 }} />
      </picture>
      {/* Selected at 2x: 8×8 CSS pixels, its own size, on black. */}
      <div
        style={{
          position: "absolute",
          left: 64,
          top: 0,
          width: 32,
          height: 36,
          background: "#000",
        }}
      >
        <img srcSet="/b2x.gif 2x" alt="" style={{ display: "block" }} />
        <Density />
      </div>
    </Reel>
  );
}
