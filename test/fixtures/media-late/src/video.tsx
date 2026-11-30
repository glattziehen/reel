import { Clip, Reel, useFrame } from "reel";

// Rendered only from frame 5 on, so it is not in the tree at boot.
function Late() {
  return useFrame() >= 5 ? <audio src="/click.wav" /> : null;
}

// In the tree at boot, but its file changes on frame 5.
function Switched() {
  return <audio src={useFrame() >= 5 ? "/b.wav" : "/a.wav"} />;
}

// Muted from frame 5 on.
function Hushed() {
  return <video src="/a.wav" muted={useFrame() >= 5} />;
}

// Its level changes on frame 5.
function Louder() {
  return <audio src="/a.wav" data-volume={useFrame() < 5 ? 0 : 1} />;
}

// Gone from frame 5 on.
function Early() {
  return useFrame() < 5 ? <audio src="/a.wav" /> : null;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10} style={{ background: "#fff" }}>
        <Late />
        <Switched />
        <Hushed />
        <Louder />
        <Early />
      </Clip>
    </Reel>
  );
}
