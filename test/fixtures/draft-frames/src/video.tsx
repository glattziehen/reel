import { Reel, useFrame } from "reel";

// Loading the module needs a display tick before the first capture.
await new Promise(requestAnimationFrame);

function Colour() {
  const frame = useFrame();
  return <div style={{ position: "absolute", inset: 0, background: frame % 2 ? "blue" : "red" }} />;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={4}>
      <Colour />
    </Reel>
  );
}
