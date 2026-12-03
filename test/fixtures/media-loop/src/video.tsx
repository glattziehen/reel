import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={20}>
        {/* Even without a file: footage never loops. */}
        <video loop muted />
      </Clip>
    </Reel>
  );
}
