// Four scenes of the kind an agent writes, at 1920×1080: a per-letter title
// over a slow push-in with a CSS spinner, a lower third wiped in over a
// zooming backdrop, a list revealed item by item, and an end card; joined by
// fade, slide and wipe. Nothing in it may be reported.
import { Clip, Reel, Sequence, fade, slide, wipe } from "reel";
import { List } from "./scenes/list";
import { Lower } from "./scenes/lower";
import { Title } from "./scenes/title";
import "./styles.css";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Sequence>
        <Clip name="title" frames={150}>
          <Title />
        </Clip>
        <Clip name="lower" frames={120} enter={fade(20)}>
          <Lower />
        </Clip>
        <Clip name="list" frames={120} enter={slide(20)}>
          <List />
        </Clip>
        <Clip name="end" frames={60} enter={wipe(15)} className="card">
          <h1>Thanks</h1>
        </Clip>
      </Sequence>
    </Reel>
  );
}
