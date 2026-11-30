import { Clip, Reel, Sequence, fade } from "reel";
import { Intro } from "./scenes/intro";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="intro" frames={90}>
          <Intro />
        </Clip>
        <Clip name="end" frames={60} enter={fade(15)} className="end">
          <p>Made with reel</p>
        </Clip>
      </Sequence>
    </Reel>
  );
}
