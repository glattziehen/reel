import { Clip, Reel } from "reel";
import { Card } from "../card";

export default function Wide() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip name="card" frames={30}>
        <Card title="Costs rise" />
      </Clip>
    </Reel>
  );
}
