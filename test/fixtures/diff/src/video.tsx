import { Clip, Reel, Sequence } from "reel";
import { Intro } from "./scenes/intro";
import { Middle } from "./scenes/middle";
import { Photo } from "./scenes/photo";

// Three clips of 20 frames at 10 fps: intro [0, 20), middle [20, 40), photo [40, 60),
// and a bar outside every clip.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="intro" frames={20}>
          <Intro />
        </Clip>
        <Clip name="middle" frames={20}>
          <Middle />
        </Clip>
        <Clip name="photo" frames={20}>
          <Photo />
          <img src="/logo.svg" style={{ position: "absolute", right: 8, top: 8, width: 24 }} />
        </Clip>
      </Sequence>
      <div
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          width: 320,
          height: 4,
          background: "#64748b",
        }}
      />
    </Reel>
  );
}
