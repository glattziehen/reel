import { Filters } from "./paint/filters";
import { Clip, Montage, Reel, fade, progress, useFrame } from "reel";
import { Sunrise } from "./paint/sunrise";
import { Brand, RENDER_FRAMES, Render } from "./scenes/render";
import { Workbench } from "./scenes/workbench";
// full.css carries every axis; the headlines use SOFT and WONK.
import "@fontsource-variable/fraunces/full.css";
import "@fontsource-variable/fraunces/full-italic.css";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

function Title() {
  const frame = useFrame();
  return (
    <>
      <Sunrise id="opening" t={0.75 + 0.25 * progress(frame, 0, 106)} drift={frame / 160} />
      <Brand opening opacity={0.8 + 0.2 * progress(frame, 0, 22)} />
    </>
  );
}

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Filters />
      <Montage>
        <Clip name="title" frames={106}>
          <Title />
        </Clip>
        <Clip name="loop" frames={410} enter={fade(18)} className="stage">
          <Workbench />
        </Clip>
        <Clip name="render" frames={RENDER_FRAMES} enter={fade(18)} className="stage">
          <Render />
        </Clip>
      </Montage>
      <img
        src="/paper.svg"
        alt=""
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          mixBlendMode: "multiply",
          opacity: 0.65,
        }}
      />
    </Reel>
  );
}
