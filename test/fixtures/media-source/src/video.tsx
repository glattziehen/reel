import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={5}>
        <video muted>
          <source src="/clip.mp4" type="video/mp4" />
        </video>
      </Clip>
    </Reel>
  );
}
