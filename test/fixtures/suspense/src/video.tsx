import { lazy, use } from "react";
import { Clip, Reel, useFrame } from "reel";

// Fetched once; the first frame waits until it has arrived.
const data = fetch("/data.json").then(
  (response) => response.json() as Promise<{ title: string; color: string }>,
);
// Asked for only once data.json has arrived, so one commit swaps the
// outer boundary's fallback for <Reel>'s.
const detail = data.then(() =>
  fetch("/detail.json").then((response) => response.json() as Promise<{ detail: string }>),
);
const Badge = lazy(() => import("./badge"));

function Title({ title }: { title: string }) {
  const color = use(detail).detail;
  return (
    <h1 style={{ margin: 0, width: 120, height: 30, background: color, fontSize: 12 }}>{title}</h1>
  );
}

// Imported only once frame 5 is shown, so that seek suspends and must wait.
function LateBadge() {
  return useFrame() >= 5 ? <Badge /> : null;
}

export default function Video() {
  // Suspends before <Reel> exists: the runtime's own boundary waits for it.
  const { title } = use(data);
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="card" frames={20} style={{ background: "white" }}>
        <Title title={title} />
        <LateBadge />
      </Clip>
    </Reel>
  );
}
