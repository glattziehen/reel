# The README's demo video

A reel project: `src/video.tsx` is the 39.6-second video embedded in the repository's README. It links the checkout's reel (`file:..`), so it always shows the current version.

When a feature changes what the video shows, update it here:

```sh
cd demo
npm install
npm run -s reel -- init        # writes AGENTS.md and the skill for an agent working here
npm run -s reel -- check
npm run -s reel -- render --crf 30   # writes render.mp4, which git ignores
```

GitHub plays a video in a README only from its own uploads, not from the repository. So after a render, upload `render.mp4` to the pull request (`gh pr edit <n> --attach demo/render.mp4`) and put the new `user-attachments` link in the README. The MP4 stays out of git; `AGENTS.md` has the steps for agents.

The painting is entirely procedural. `src/paint/landscape.tsx` draws the mountains and pines with a seeded Canvas brush. Each bristle leaves a different length of paint. `src/paint/sunrise.tsx` animates the sky, sun and reflections. `src/paint/birds.tsx` draws the three birds and the revised flock of 100. `src/paint/flock.ts` simulates nearby birds matching speed and keeping their distance in three dimensions. It stores each step so scrubbing works in either direction. `src/paint/canvas.tsx` adds brush marks and linen weave in SVG.

The viewer uses screenshots of reel preview at 1100×620 and 3× pixel density. The demo animates the stage, pointer, playback controls and comment text over them. The agent edit is scripted. The typography pairs the viewer’s system font with JetBrains Mono (SIL Open Font License, via Fontsource).
