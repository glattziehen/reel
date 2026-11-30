import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={window.innerWidth === 1920 ? 400 : 300} height={180} fps={10}>
      <Clip frames={5}>size</Clip>
    </Reel>
  );
}
