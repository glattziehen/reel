# The README's demo video

A reel project: `src/video.tsx` is the 32-second video embedded in the repository's README. It links the checkout's reel (`file:..`), so it always shows the current version.

When a feature changes what the video shows, update it here:

```sh
cd demo
npm install
npx reel init        # writes AGENTS.md and the skill for an agent working here
npx reel check
npx reel render --crf 30 -o reel.mp4   # about 0.8 MB, small enough for git
```

GitHub plays a video in a README only from its own uploads, not from the repository. So after a render, upload `reel.mp4` (`gh pr edit <n> --attach demo/reel.mp4`, or drag it into a comment) and put the new `user-attachments` link in the README.

The look is dry-brush gouache: the SVG filters in `src/paint/filters.tsx` give shapes ragged edges and dry streaks, and `public/paper.svg` is the paper grain. Fonts are Fraunces and JetBrains Mono, both under the SIL Open Font License (`src/fonts/`).
