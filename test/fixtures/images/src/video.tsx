import { Clip, Reel, Sequence, useFrame } from "reel";
// Written by the test: 8×8 PNGs of one colour.
import red from "./red.png";
import "./styles.css";

function Photo() {
  // The background appears only from the clip's frame 2.
  const frame = useFrame();
  return (
    <>
      <img
        src={red}
        alt=""
        style={{ position: "absolute", left: 0, top: 0, width: 160, height: 180 }}
      />
      <div className="bg" style={{ display: frame >= 2 ? "block" : "none" }} />
    </>
  );
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip style={{ background: "#fff" }}>
        <Sequence>
          <Clip frames={5} />
          <Clip name="photo" frames={10}>
            <Photo />
          </Clip>
        </Sequence>
      </Clip>
    </Reel>
  );
}
