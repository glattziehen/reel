import { Clip, Montage, Reel, fade } from "reel";
import { A } from "./a";
import { Bar } from "./bar";
import { B } from "./b";
import { C } from "./c";
import "./styles.css";

// Chunks: a f0–29, b f30–49, c f50–79. c fades in over b's last 10
// frames, so b shows in c's chunk; b enters on a cut. a and c import
// shared.ts; b plays public/b.wav and c public/c.wav, which the test
// writes. The bar draws over every clip.
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30}>
      <Montage>
        <Clip name="a" frames={30}>
          <A />
        </Clip>
        <Clip name="b" frames={30}>
          <B />
        </Clip>
        <Clip name="c" frames={30} enter={fade(10)}>
          <C />
        </Clip>
      </Montage>
      <Bar />
    </Reel>
  );
}
