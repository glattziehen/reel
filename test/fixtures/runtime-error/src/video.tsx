import { Clip, Reel, useFrame } from "reel";

function Countdown() {
  const frame = useFrame();
  if (frame >= 5) throw new Error(`no frame ${frame}`);
  return <p>{5 - frame}</p>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="countdown" start={10} frames={10}>
        <Countdown />
      </Clip>
    </Reel>
  );
}
