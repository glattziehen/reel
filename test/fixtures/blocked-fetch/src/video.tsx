import { use } from "react";
import { Clip, Reel } from "reel";

const remote = fetch("https://example.com/data.json").then((response) => response.text());

function Remote() {
  return <p>{use(remote)}</p>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={5}>
        <Remote />
      </Clip>
    </Reel>
  );
}
