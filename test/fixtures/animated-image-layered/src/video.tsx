import { Reel, useFrame } from "reel";
import "./styles.css";

// The test writes public/a.gif. From frame 5 a layered rule takes the
// swap's content away.
export default function Video() {
  return (
    <Reel width={64} height={36} fps={10} frames={10}>
      <div className={useFrame() >= 5 ? "clock" : undefined}>
        <img src="/a.gif" alt="" style={{ width: 32, height: 36 }} />
      </div>
    </Reel>
  );
}
