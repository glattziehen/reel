## Making videos with reel

This project is a video made with reel. The video is the default export of `src/video.tsx`: a React component whose output depends only on the current frame. A project of several videos has one file per video in `src/videos/`, and commands take `--video <name>`. `npx reel` runs the project's own reel.

Before writing or editing the video, read `.agents/skills/reel/SKILL.md`.

Work in this loop:

1. Write or edit the components in `src/`.
2. Check: `npx reel check` until it reports no error; fix each warning, or keep it on purpose and say why.
3. Look: `npx reel frames` writes contact sheets and prints their paths; open them and fix what you see. To see chosen moments of one scene, such as an entrance and its settled state, run `npx reel frames --scene <name> --at <f,…>` with frames counted from the clip's start, as in your code. Sheets are stills: check motion with `npx reel inspect --scene <name> --range <a-b>`, which prints how each element moves and the frame it stops on, and sound with `npx reel audio`.
4. Run `npx reel render` only when the user asks for the video file.

When the user mentions their comments or review from the preview, they are in `.reel/comments.md` (`.reel/comments-<name>.md` per video in a project of several); read the skill's `review.md` before acting on them.

`npx reel init` refreshes this block and the skill after reel is upgraded; text outside the reel markers stays as you wrote it. To start another project without the example scenes, run `npx reel init --bare <dir>`.
