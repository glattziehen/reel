import { Clip, Reel, Sequence, fade } from "reel";
import { End } from "./scenes/end";
import { Intro } from "./scenes/intro";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="intro" frames={105}>
          <Intro />
        </Clip>
        <Clip name="end" frames={75} enter={fade()}>
          <End />
        </Clip>
      </Sequence>
    </Reel>
  );
}
