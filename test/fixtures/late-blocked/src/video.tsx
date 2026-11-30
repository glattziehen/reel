import { use } from "react";
import { Clip, Reel, useFrame } from "reel";

let remote: Promise<string> | undefined;

// Asks for a remote file only once frame 5 shows: the seek, not the boot, fails.
function Late() {
  if (useFrame() < 5) return null;
  remote ??= fetch("https://example.com/late.json").then((response) => response.text());
  return <p>{use(remote)}</p>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10}>
        <img src="https://example.com/boot.png" alt="" />
        <Late />
      </Clip>
    </Reel>
  );
}
