import { Reel, Montage } from "reel";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        {/* One <Clip name="…" frames={…}> per scene, each scene a component in src/scenes/. */}
      </Montage>
    </Reel>
  );
}
