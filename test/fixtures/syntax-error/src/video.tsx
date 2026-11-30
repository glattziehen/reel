import { Clip, Reel } from "reel";
import { Broken } from "./scenes/broken";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10}>
        <Broken />
      </Clip>
    </Reel>
  );
}
