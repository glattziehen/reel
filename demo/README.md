# The README's demo video

A reel project: `src/video.tsx` is the 26-second video shown in the repository's README as `demo.webp`. It links the checkout's reel (`file:..`), so it always shows the current version.

When a feature changes what the video shows, update it here:

```sh
cd demo
npm install
npm run -s reel -- init        # writes AGENTS.md and the skill for an agent working here
npm run -s reel -- check
npm run -s reel -- render --crf 18   # writes render.mp4, which git ignores
mkdir -p .reel/webp && ffmpeg -i render.mp4 -vf "fps=25,scale=1280:-1:flags=lanczos" .reel/webp/%04d.png
img2webp -loop 0 -lossy -q 75 -kmin 12 -kmax 25 -d 40 .reel/webp/*.png -o demo.webp
rm -r .reel/webp
```

GitHub plays a video in a README only from its own uploads, not from a file in the repository, and npm plays none. An animated WebP is an image, so the README shows `demo.webp` on both. `img2webp` comes with libwebp (`brew install webp`). It sets a keyframe at least every 25 frames. ffmpeg's own WebP encoder has no keyframe control, and its lossy errors build up into blocks across the painted sky. At quality 75 the file is about 7 MB.

The painting is entirely procedural. `src/paint/landscape.tsx` draws the mountains and pines with a seeded Canvas brush. Each bristle leaves a different length of paint. `src/paint/sunrise.tsx` animates the sky, sun, birds and reflections. `src/paint/canvas.tsx` adds brush marks and linen weave in SVG.

Fonts are Fraunces and JetBrains Mono, both under the SIL Open Font License, installed from npm (Fontsource).
