# The README's demo video

This project is the video embedded in the repository's `README.md`. The MP4 is not in git: GitHub plays a README video only from its own uploads.

After you change the video:

1. Render it: `npx reel render --crf 30` writes `render.mp4`.
2. Upload it to your pull request: `gh pr edit <number> --attach demo/render.mp4`. This appends the video to the PR description.
3. Copy the new `https://github.com/user-attachments/assets/…` link from the PR description and replace the old link in the repository's `README.md`, on its own line.
4. Never commit the MP4.

<!-- reel:begin -->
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
<!-- reel:end -->
