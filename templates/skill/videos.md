Read this when the user wants more than one video from this project: another aspect ratio, a short and a long cut, versions with other text.

# Several videos

Each `src/videos/<name>.tsx` is a video named `<name>`: its default export returns a `<Reel>`, as `src/video.tsx` does. A kept `src/video.tsx` is the video named `video`; no file in `src/videos/` may take that name. Names are up to 64 letters, digits, `-` and `_`, starting with a letter or digit.

Share content as ordinary components with props, in files outside `src/videos/`, and import them into each video. Pass what differs (text, lengths, which scenes) as props; read the canvas with `useReel()` to lay out for its shape.

```tsx
// src/card.tsx
import { appear, useFrame, useReel } from "reel";

export function Card({ heading, line }: { heading: string; line: string }) {
  const frame = useFrame();
  const { width, height } = useReel();
  // Sizes follow the shorter side, so one layout fits 16:9 and 9:16.
  const unit = Math.min(width, height) / 100;
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", gap: 3 * unit, padding: 8 * unit, textAlign: "center", background: "#0f172a", color: "white", scale: 1 + frame * 0.0004 }}>
      <h1 style={{ ...appear(frame), fontSize: 11 * unit, margin: 0 }}>{heading}</h1>
      <p style={{ ...appear(frame, 1), fontSize: 5.5 * unit, margin: 0 }}>{line}</p>
    </div>
  );
}
```

```tsx
// src/videos/wide.tsx
import { Clip, Reel } from "reel";
import { Card } from "../card";
import "../styles.css";

export default function Wide() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Clip name="card" frames={120}>
        <Card heading="Costs fell 12%" line="In every region, third quarter" />
      </Clip>
    </Reel>
  );
}
```

```tsx
// src/videos/tall.tsx
import { Clip, Reel } from "reel";
import { Card } from "../card";
import "../styles.css";

export default function Tall() {
  return (
    <Reel width={1080} height={1920} fps={30}>
      <Clip name="card" frames={90}>
        <Card heading="Costs fell 12%" line="Third quarter" />
      </Clip>
    </Reel>
  );
}
```

## Commands

- `--video <name>` picks one video for every command that opens one (all but `init`, `doctor` and `frames <file>`). With only one video, it may be left out and every command works as on a single video.
- With several videos and no `--video`, `reel check` checks every video and `reel render` renders every video, each to `render-<name>.mp4` (`src/video.tsx` to `render.mp4`); text output heads each video's part `video <name>:`, and `--json` gives `{ videos: [{ video, … }] }`. After editing a shared component, run `reel check` without `--video`: the edit reaches every video that imports it.
- With several videos, `reel frames`, `inspect`, `diff` and `audio` need `--video`, since they look at one video's frames; without it they exit 2 naming the videos. So do `--scene`, `--range`, `--at` and `-o`, which name clips, frames or a file of one video.
- Each video's findings go to `.reel/findings-<name>.json` and its sheets to `.reel/frames-<name>/`; `src/video.tsx` keeps `.reel/findings.json`, `.reel/frames/` and `render.mp4`.
- `reel preview` shows one video at a time and has a menu to switch; `--video` opens it on that one. Each video's review comments are in `.reel/comments-<name>.md` and name the video; `reel comments --video <name>` prints and marks them.
