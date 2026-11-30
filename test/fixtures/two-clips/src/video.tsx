import { Clip, Reel, Sequence, fade } from "reel";
import { Intro } from "./scenes/intro";
import { Chart } from "./scenes/chart";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="intro" frames={30}>
          <Intro />
        </Clip>
        <Clip name="chart" frames={40} enter={fade(10)}>
          <Chart />
        </Clip>
      </Sequence>
    </Reel>
  );
}
