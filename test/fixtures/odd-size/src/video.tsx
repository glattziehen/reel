import { Clip, Reel } from "reel";
import "./styles.css";

// 181 px tall: a draft at half scale must lay out at 181, as the full render does.
export default function Video() {
  return (
    <Reel width={322} height={181} fps={10}>
      <Clip frames={2} className="probe">
        {null}
      </Clip>
    </Reel>
  );
}
