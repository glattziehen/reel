import { Clip, Reel } from "reel";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={3}>
        <div className="card" />
        <div className="badge" />
        <div className="mark" />
      </Clip>
    </Reel>
  );
}
