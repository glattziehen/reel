## Making videos with reel

This project is a video made with reel. The video is the default export of `src/video.tsx`: a React component whose output depends only on the current frame. A project of several videos has one file per video in `src/videos/`, and commands take `--video <name>`. `npx reel` runs the project's own reel.

Before writing or editing the video, read `.agents/skills/reel/SKILL.md`.

Work in this loop:

1. Write or edit the components in `src/`.
2. Check: `npx reel check` until it reports no error. Notes are optional advice: change what a note describes only if you did not mean it; keep a deliberate design as it is and tell the user why in one line.
3. Look: `npx reel frames` writes contact sheets and prints their paths; open them and fix what you see. For chosen frames of one scene, such as an entrance or its settled state, add `--scene <name> --at <f,…>`, counted from 0 at the clip's start. Sheets are stills: check motion with `npx reel inspect --scene <name> --range <a-b>`, which prints how each element moves, and sound with `npx reel audio`.
4. Run `npx reel render` only when the user asks for the video file.

When the user mentions their comments or review from the preview, they are in `.reel/comments.md` (`.reel/comments-<name>.md` per video in a project of several); read the skill's `review.md` before acting on them.

`npx reel init` refreshes this block and the skill after reel is upgraded; text outside the reel markers stays as you wrote it. To start another project without the example scenes, run `npx reel init --bare <dir>`.
