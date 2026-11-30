## Making videos with reel

This project is a video made with reel. The video is the default export of `src/video.tsx`: a React component whose output depends only on the current frame. `npx reel` runs the project's own reel.

Before writing or editing the video, read `.agents/skills/reel/SKILL.md`.

Work in this loop:

1. Write or edit the components in `src/`.
2. Look: `npx reel frames --at <f,…>` writes the frames you name as images and prints their paths; open them, and fix what you see and every finding it prints.
3. Run `npx reel render` only when the user asks for the video file.

`npx reel init` refreshes this block and the skill after reel is upgraded; text outside the reel markers stays as you wrote it.
