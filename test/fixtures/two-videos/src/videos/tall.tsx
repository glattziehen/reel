import { Clip, Reel } from "reel";
import { Card } from "../card";

export default function Tall() {
  return (
    <Reel width={180} height={320} fps={10}>
      <Clip name="card" frames={20}>
        <Card title="Costs rise" />
      </Clip>
    </Reel>
  );
}
