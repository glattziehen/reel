import { Clip, Reel } from "reel";
import { A } from "./a";
import { B } from "./b";
import { palette } from "./palette";
import { Scene } from "./scene";
import "./styles.css";
import { flags } from "./flags";
import * as scenes from "./title";
const W = palette.wide;
// Longer than a file name may be: a string that cannot be a path.
const CAPTION =
  "a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on a caption that runs on ";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="a" frames={W}>
        <A />
      </Clip>
      <Clip name="b" frames={10}>
        <B />
      </Clip>
      <Clip name="c" frames={10}>
        <img src="/logo.svg" alt={CAPTION} />
      </Clip>
      <Scene />
      {flags.badge && (
        <Clip name="badge" frames={10}>
          <p>new</p>
        </Clip>
      )}
      <Clip name="d" frames={10}>
        <scenes.Title />
      </Clip>
    </Reel>
  );
}
