# The README's demo video

A reel project: `src/video.tsx` is the 26-second video embedded in the repository's README. It links the checkout's reel (`file:..`), so it always shows the current version.

When a feature changes what the video shows, update it here:

```sh
cd demo
npm install
npm run -s reel -- init        # writes AGENTS.md and the skill for an agent working here
npm run -s reel -- check
npm run -s reel -- render --crf 30   # writes render.mp4, which git ignores
```

GitHub plays a video in a README only from its own uploads, not from the repository. So after a render, upload `render.mp4` to the pull request (`gh pr edit <n> --attach demo/render.mp4`) and put the new `user-attachments` link in the README. The MP4 stays out of git; `AGENTS.md` has the steps for agents.

The painting is entirely procedural. `src/paint/landscape.tsx` draws the mountains and pines with a seeded Canvas brush. Each bristle leaves a different length of paint. `src/paint/sunrise.tsx` animates the sky, sun, birds and reflections. `src/paint/canvas.tsx` adds brush marks and linen weave in SVG.

Fonts are Fraunces and JetBrains Mono, both under the SIL Open Font License, installed from npm (Fontsource).
