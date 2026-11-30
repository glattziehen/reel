import { lazy, use } from "react";
import { Clip, Reel, useFrame } from "reel";

// Fetched once; the first frame waits until it has arrived.
const data = fetch("/data.json").then(
  (response) => response.json() as Promise<{ title: string; color: string }>,
);
const Badge = lazy(() => import("./badge"));

function Title() {
  const { title, color } = use(data);
  return (
    <h1 style={{ margin: 0, width: 120, height: 30, background: color, fontSize: 12 }}>{title}</h1>
  );
}

// Imported only once frame 5 is shown, so that seek suspends and must wait.
function LateBadge() {
  return useFrame() >= 5 ? <Badge /> : null;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20} style={{ background: "white" }}>
        <Title />
        <LateBadge />
      </Clip>
    </Reel>
  );
}
