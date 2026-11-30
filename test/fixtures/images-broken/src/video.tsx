import { Clip, Reel } from "reel";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="card" frames={3}>
        <img src="/gone.png" alt="" />
        <img src="/broken.png" alt="" />
        <div style={{ backgroundImage: "url('/nothing.png')", width: 10, height: 10 }} />
      </Clip>
    </Reel>
  );
}
