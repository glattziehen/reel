import { Clip, Reel, Sequence, fade } from "reel";
import { Title } from "./scenes/title";
import { Bars } from "./scenes/bars";

// Three named clips in a sequence, the second entering over the first, and
// a named clip nested in the third: 180 frames.
export default function Video() {
  return (
    <Reel width={640} height={360} fps={30}>
      <Sequence>
        <Clip name="intro" frames={60}>
          <Title />
        </Clip>
        <Clip name="bars" frames={90} enter={fade(15)}>
          <Bars />
        </Clip>
        <Clip name="outro" frames={45}>
          <div style={{ position: "absolute", inset: 0, background: "#111827" }} />
          <Clip name="credits" start={15} frames={30}>
            <p style={{ color: "white", fontSize: 32, margin: 40 }}>Made with reel</p>
          </Clip>
        </Clip>
      </Sequence>
    </Reel>
  );
}
