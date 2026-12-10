import { Clip, Montage, Reel, fade } from "reel";
import { Filters, Paper } from "./paint/filters";
import { Caption } from "./scenes/caption";
import { RENDER_FRAMES, Render } from "./scenes/render";
import { Title } from "./scenes/title";
import { STEPS, Workbench } from "./scenes/workbench";
import "./styles.css";

// Frames each scene overlaps the one before: the default fade, 0.6 s at 30 fps.
const FADE = 18;

// The README's demo: what reel does, in four steps.
export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Filters />
      <Montage>
        <Clip name="title" frames={100}>
          <Title line="Put your agent in the director’s chair." />
        </Clip>
        <Clip name="loop" frames={600} enter={fade(FADE)} className="stage">
          <Workbench />
          <Montage>
            <Clip name="write" frames={STEPS.check}>
              <Caption
                numeral="i."
                headline="The agent writes React."
                line="Every frame is a function of its number."
                until={STEPS.check}
              />
            </Clip>
            <Clip name="check" frames={STEPS.fix - STEPS.check}>
              <Caption
                numeral="ii."
                headline="reel checks it."
                line="Types, lint and sampled frames, as findings an agent can act on."
                until={STEPS.fix - STEPS.check}
              />
            </Clip>
            <Clip name="fix" frames={600 - STEPS.fix}>
              <Caption
                numeral="iii."
                headline="The agent fixes it."
                line="Each finding names the line and the fix."
                until={600 - STEPS.fix - FADE}
              />
            </Clip>
          </Montage>
        </Clip>
        <Clip name="render" frames={RENDER_FRAMES} enter={fade(FADE)} className="stage">
          <Render />
          <Caption
            numeral="iv."
            headline="reel renders it."
            line="Frame by frame in headless Chromium, into one MP4."
            until={RENDER_FRAMES - FADE}
          />
        </Clip>
        <Clip name="outro" frames={100} enter={fade(FADE)}>
          <Title line="Write. Check. Render." />
        </Clip>
      </Montage>
      <Paper />
    </Reel>
  );
}
