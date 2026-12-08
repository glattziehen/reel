import { Clip, Reel, Montage, fade } from "reel";
import { Intro } from "./scenes/intro";
import { Problem } from "./scenes/problem";
import "./styles.css";

// 30 + 60 - 10 = 80 frames: intro 0–29, problem 20–79, its label 40–69.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30}>
      <Montage>
        <Clip name="intro" frames={30}>
          <Intro />
        </Clip>
        <Clip name="problem" frames={60} enter={fade(10)}>
          <Problem />
          <Clip name="label" start={20} frames={30}>
            <p className="label">Up 12%</p>
            <p className="source">Source: survey</p>
          </Clip>
        </Clip>
      </Montage>
    </Reel>
  );
}
