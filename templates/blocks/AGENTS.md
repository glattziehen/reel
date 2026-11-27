# Making videos with reel

This project is a video made with `reel` __version__. You write HTML, CSS and a JavaScript timeline; `reel` opens the page in headless Chromium, seeks it to the time *t* of every frame, screenshots it and encodes an MP4. Each frame is captured on its own, possibly by a different browser and after visiting other times, so **everything visible must be a function of *t***. The `reel` commands are your eyes and your test suite: check every change with them before you call it done.

`reel init` rewrites the text between the `reel:begin` and `reel:end` markers of this file and of `.gitignore`, and `.reel/`; write your own notes outside the markers. Every other file is yours: `reel` creates it once and never changes it.

## Project

```
reel.json              {"reel": "<version>", "width": 1920, "height": 1080, "fps": 30, "shared": ["shared/tokens.css"]}
scene.html, scene.js   the root module: the whole video, a <reel-sequence> of chapters
chapters/01-intro/     an example chapter: a module of its own; replace it
shared/tokens.css      stylesheets in "shared" load into every module: colours, type scale, @font-face
shared/fonts/          font files, declared with @font-face in shared/tokens.css
assets/                images, footage, audio
vendor/                third-party ES modules, copied in as files
.reel/                 types.d.ts for scene.js (committed); snapshots and caches (ignored)
```

A **module** is a directory with `scene.html` and `scene.js`. Modules nest: the root mounts chapters, a chapter may mount scenes. The root may also hold markup of its own beside its `<reel-sequence>`, such as a full-frame background image or the music's `<audio>`. Every module has its own local time starting at 0, and every command works on any module: `reel snapshot chapters/02-problem` shows that chapter alone, with the project's size, fps and shared styles.

## Module contract

`scene.html` holds markup and a `<style>`. It is mounted in its own shadow root, so class names never collide with other modules' and a module's selectors cannot reach outside it. Relative paths in it (`src`, `href`, `url()`) resolve against the module's directory, and those in a shared stylesheet against that stylesheet; a path starting with `/` is from the project root.

```html
<style>
  :host {
    background: var(--color-background);
    color: var(--color-text);
    font-family: var(--font-display);
  }
  .scene { position: absolute; inset: 0; }
  .title { position: absolute; left: 240px; top: 420px; margin: 0; font-size: 120px; }
  .bar { position: absolute; left: 240px; top: 600px; width: 800px; height: 12px;
         background: var(--color-accent); transform-origin: left; }
</style>

<div class="scene">
  <h1 class="title">Costs rise every year</h1>
  <div class="bar"></div>
</div>
```

`scene.js` default-exports `{ duration, build(ctx) }`. `build` runs once, before the first frame. Either it adds tweens to the paused GSAP timeline `ctx.tl`, which `reel` seeks to every frame's time:

```js
/** @type {reel.Scene} */
export default {
  duration: 4, // seconds
  build({ q, tl }) {
    tl.fromTo(q(".title"), { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.6 }, 0)
      .fromTo(q(".bar"), { scaleX: 0 }, { scaleX: 1, duration: 1.2, ease: "power2.inOut" }, 0.4)
      .to(q(".scene"), { opacity: 0, duration: 0.4 }, 3.6);
  },
};
```

or it returns `{ seek(t) }`, for canvas, WebGL or hand-written drawing. `reel` seeks `ctx.tl` first and then calls your `seek`, so HTML over a canvas can still be tweened on `ctx.tl`. `seek` must draw the complete state for *t* from scratch, whatever time was drawn before, and finish before it returns (or before its promise resolves); never wait for `requestAnimationFrame`, which does not fire while `reel` holds the clock.

With `<canvas width="1920" height="1080"></canvas>` in `scene.html`:

```js
/** @type {reel.Scene} */
export default {
  duration: 3,
  build({ root, width, height }) {
    const canvas = root.querySelector("canvas");
    const context = canvas.getContext("2d");
    return {
      seek(t) {
        context.clearRect(0, 0, width, height);
        context.fillStyle = "#f97316";
        context.fillRect(t * 400, height / 2 - 40, 80, 80);
      },
    };
  },
};
```

`ctx` holds:

- `root`: the module's shadow root.
- `q(selector)`: an array of the matching elements inside the module.
- `tl`: the paused timeline; position each tween with the third argument, in seconds of module time.
- `gsap`: GSAP __gsap__, bundled with `reel`. Never import or load GSAP yourself.
- `random()`: numbers in [0, 1), seeded by the module's path, the same sequence on every load.
- `width`, `height`, `fps`: the project's frame size and rate.

`duration` is the module's length in seconds. A module that mounts children may omit it and lasts until its last child ends. CSS `@keyframes` animations, infinite ones included, are allowed: `reel` pauses them and sets their time on every seek.

A module may also export `expect`, assertions that `reel check` evaluates on its samples (each `appearsBy` time is sampled exactly). Selectors match inside the module; each must match exactly one element. Visible means rendered, opacity ≥ 0.5 and on the canvas. `keepsMoving` watches the element's own box, opacity and transform, not its children's.

```js
/** @type {reel.Assertion[]} */
export const expect = [
  { appearsBy: ".title", at: 0.8 },     // opacity ≥ 0.5 by t = 0.8 s
  { before: [".title", ".bar"] },       // .title appears before .bar
  { staysInFrame: ".bar" },             // never leaves the canvas
  { keepsMoving: ".bar", maxStatic: 3 },   // never still for more than 3 s
];
```

`.reel/types.d.ts` declares `reel.Scene`, `reel.SceneContext` and `reel.Assertion`; `jsconfig.json` makes them visible to editors. Put `// @ts-check` at the top of a `scene.js` to have an editor check it.

## Placing modules in time

```html
<reel-sequence>
  <reel-scene src="chapters/01-hook"></reel-scene>
  <reel-scene src="chapters/02-problem" overlap="0.5"></reel-scene>
  <reel-scene src="chapters/03-fix"></reel-scene>
</reel-sequence>
```

- A `<reel-sequence>` plays its `<reel-scene>`s back to back, each for its own `duration`. A chapter that grows pushes the later ones back, so no other file changes.
- `overlap="s"` starts a scene `s` seconds before the previous one ends (for a transition); `start="s"` places it at second `s` of the parent instead of its slot. Not on the first scene of a sequence, and no longer than the previous scene.
- `src` is relative to the parent module, or to the project root with a leading `/`. Write the end tag: `<reel-scene src="x" />` swallows the next scene.
- Each mounted module fills its parent's box (`position: absolute; inset: 0`), later ones on top. Only active modules show; a module is hidden outside its time window.
- A parent may tween its children's hosts on its own timeline. To cross-fade into the second scene above, which starts at 3.5 s when the first lasts 4 s, the root's `build` does `tl.fromTo(q("reel-scene")[1], { opacity: 0 }, { opacity: 1, duration: 0.5 }, 3.5)`. A cross-fade between two chapters of text shows both texts ghosted over each other, and the overlap checks skip text pairs from the two sides: between text chapters, fade the outgoing text out before the overlap starts, and use `overlap` where the picture carries over (a background, an image, a canvas). A chapter whose `:host` has an opaque `background` (as `reel add` writes it) hides the outgoing chapter and the root's background; remove it to let them show.
- At a hard cut (no `overlap`), show the incoming chapter's content from its first frame. An outgoing fade followed by a delayed entrance leaves empty frames at the seam, which no check reports and reviewers flag.
- The video's length is the sum of its chapters' durations minus every `overlap`: 4 s + 4 s with `overlap="0.5"` lasts 7.5 s.
- `reel add chapters/02-problem [--after chapters/01-hook] [--duration 3]` creates a module from a template and inserts its `<reel-scene>` into the parent's sequence; several agents may run it at once. To remove a module, delete its directory and its `<reel-scene>` line.

## Rules

Each rule follows from how frames are captured; the code in brackets is the finding that enforces it.

- Derive everything visible from *t*: from `ctx.tl`, a CSS animation, or your own `seek(t)`. Never use timers or clocks (`setTimeout`, `setInterval`, `requestAnimationFrame`, `Date.now()`, `new Date()`, `performance.now()`) [`timer_or_raf`, `nondeterministic_api`]; the clock is frozen and frames are captured out of order.
- Draw random values from `ctx.random`, once, in `build`, never from `Math.random` or inside `seek` [`nondeterministic_api`, `nondeterministic_frame`]: the same frame must look the same whether it is rendered first or after others.
- Put code in `scene.js`, not in `on*` attributes such as `onload` [`inline_event_handler`]: the browser runs those outside `build` and `seek`.
- Drive each property of an element with one tween at a time: two overlapping tweens of it (a `from()` entrance over a slow drift) draw differently depending on the direction the playhead came from [`nondeterministic_frame`].
- Do not use CSS `transition` [`css_transition`]: it animates on wall-clock time after a change, not on *t*. Use a tween or a keyframe animation.
- Load nothing from the network [`external_url`, `network_request_blocked`]; renders block it. Download fonts, images and libraries into the project.
- Import project files by relative path (`./util.js`, `../../vendor/three.module.js`) [`bare_import`]. `scene.js` runs in the browser without a bundler, so `import "three"` fails; copy the library's ES module build into `vendor/`.
- Build URLs in `scene.js` with `new URL("photo.jpg", import.meta.url)`. A bare relative string resolves against the page, not the module.
- Do not animate a module's own `:host` [`host_animation`]; animate a wrapper element inside it (`.scene` above). An animation on the host runs on the parent's clock.
- Do not set `display` with `!important` in `:host` rules: `reel` must be able to hide an inactive module [`runtime_error`].
- Animate `transform` and `opacity` (`x`, `y`, `scale`, `rotation`), not `top`, `left`, `width`, `height` or `margin` [`layout_property_tween`]: layout properties move text by whole pixels, reflow neighbours and cost more per frame.
- Use only fonts declared with `@font-face` from a font file in the project, or generic families such as `sans-serif` [`font_not_declared`]. A generic family, `system-ui` included, is whatever the machine has installed, and may lack a weight or a glyph; for text that must look the same everywhere, copy a font file into `shared/fonts/` and declare it in `shared/tokens.css`.
- Footage: `<video src="clip.mp4" data-start="1" data-offset="4" data-audio></video>` shows second 4 of the file at second 1 of the module and plays on from there; before `data-start` and after the file ends it paints nothing but keeps its box. `data-audio` adds its sound to the mix, in sync; without it the clip is silent. Give the file in `src`: `<source>` children are not read [`module_markup_invalid`]. Never call `.play()`, `.pause()`, set `currentTime` or use `autoplay` [`media_playback_call`]; `reel` shows the right frame for each *t*. Style and animate the `<video>` like any element.
- Sound: `<audio src="music.mp3" data-start="0.5" data-volume="0.8"></audio>` starts at second 0.5 of its module, from the start of the file, at 0.8 × its level (default 1), and is cut when the module stops showing. It is mixed at render; the browser never plays it. Use `reel audio` for beat and word times to align cuts and captions.
- Images: plain `<img>` and CSS `background-image`. Animated GIF, APNG and animated WebP or AVIF play on the browser's own clock and are rejected [`animated_image`]: convert them to a video or a still. An SVG shown through `<img>` or `url()` cannot load other files [`image_external_resource`]: inline them as `data:` URLs, or put the SVG markup in `scene.html`. A file that does not decode is [`media_unreadable`].
- Keep each text on screen for at least 0.5 s + 0.3 s per word [`line_too_brief`].
- Keep text inside the centred 80% of the frame and images inside 90% unless they bleed off the edge [`outside_safe_zone`]; text at least 0.026 × the frame's short side (28 px at 1080p) as it shows on screen, after any `scale` or perspective [`text_too_small`]; text contrast at least 4.5:1, 3:1 at 0.04 × the short side and above, against what is actually behind it [`low_contrast`]. Layout is judged on the glyphs' ink, so tight leading is fine while letters do not touch. Text below opacity 0.5 is not judged, and an entrance or exit that keeps moving (including a blur) is judged only if it lasts 1.5 s. SVG and canvas text are not checked: look at them in `reel snapshot`.

## Assets

Before you fetch a sound effect, narration, an icon or a font, run `reel guide` and read the one topic for that asset; take it only from the sources that topic names. Never download or generate images, footage or music: use what the user provides, or none. Record every fetched or generated file in `assets/CREDITS.md`, as the topic shows.

## Commands

Every command takes a module directory (default: the current one), finds the project through the nearest `reel.json`, and accepts `--json`. Exit code 0: no `error` finding; 1: at least one `error` finding; 2: the command could not run (bad flags, no project, invalid `reel.json`, missing tool), with `--json` printing `{ "error": "<message>" }`. `reel --help` lists the commands this version has.

| Command | Use it to | `--json` output |
|---|---|---|
| `reel lint [dir]` | check source statically, in well under a second | `{ findings }` |
| `reel check [dir]` | lint, then render sample frames (4 per second and every module's start, middle and end) and check determinism, layout, contrast, timing and `expect`. `--range <a,b>` keeps the samples in [a, b); `--samples <per-second>` (up to the fps) sets the rate; `--at <t,…>` checks exactly those times and excludes the other two; `--workers <n>` | `{ findings, sampled: number[] }`; `sampled` lists the frame times checked |
| `reel watch [dir]` | keep browsers warm and re-check each module you save, alone: a chapter's save does not re-check the root, so run `reel check` on the root for the whole video; prints a viewer URL the user can open; runs until interrupted | `{ viewer }` first, then one `{ module, phase: "fast" \| "pixels", findings }` line per batch; the two batches of a check are disjoint (`fast`: lint, layout, read time, `expect`; `pixels`: determinism, contrast, still stretches), and a later save's batches replace them; `module` is `""` for the root |
| `reel inspect [dir] --at <t>` | read frame *t* as text: each visible element's module, selector, box, opacity, paint order and text | `{ t, elements: [{ module, selector, text?, rect: {x,y,w,h}, opacity, z }], findings }` |
| `reel snapshot [dir]` | see frames as PNGs. `--at <t,…>` for stills, `--range <a,b> --frames <n>`, `--review` for contact sheets (each module 0.5 s in, at its middle and 0.5 s before its end; a strip around every cut; a phone-sized copy), `--in-parent` to show a module inside its parent, `-o <dir>` (default `.reel/snapshots/<module>/`) | `{ stills: [{ t, path }], sheets: [path], findings }` |
| `reel diff [dir]` | compare frames with a git revision (`--base <rev>`, default `HEAD`) | `{ findings }` |
| `reel render [dir]` | encode an MP4. `-o <file>` (default `render.mp4`), `--draft` (half size, fast), `--range <a,b>` | `{ path, frames, seconds, findings }` |
| `reel audio <file>` | duration, peak (where a one-shot hits), loudness, beat times, tempo and (with whisper.cpp) word timestamps | `{ duration, peak?: { t, db }, loudness?, tempo?, beats: number[], words?: [{ text, t0, t1 }], findings }` |
| `reel add <dir>` | create a module and insert it into its parent's sequence | `{ created: string[], parent }` |
| `reel guide [topic]` | print a brief: `review` for a reviewer, `findings` for every finding code, one topic per kind of asset; with no topic, list them | Markdown only |
| `reel doctor` | check that FFmpeg and Chromium are installed | `{ tools: [{ name, found, version?, required }] }` |
| `reel init [dir]` | create a project, or refresh this one after upgrading `reel` | `{ changes: [{ path, action }] }` |

Times are seconds of the module's local time and snap to the nearest frame. In text mode, findings print after a command's output; none printed means none found. `inspect` is cheaper and more exact than reading an image: use it for positions, overlaps and text; use `snapshot` to judge what a viewer sees. Open the PNGs that `snapshot` writes and look at them.

`reel inspect chapters/02-problem --at 1` on the example module above prints one row per visible element, back to front:

```
t=1s · 3 elements, back to front
z  module               selector    x    y     w     h  opacity  text
0  chapters/02-problem  :host       0    0  1920  1080        1
1  chapters/02-problem  .title    240  420  1093   163        1  "Costs rise every year"
2  chapters/02-problem  .bar      240  600   400    12        1
```

`module` is the module's path (`.` for the root; `path#2` for a second mount of one module); `selector` names exactly one element inside it; `x y w h` is the element's box in frame pixels, after transforms (a block's full width, not its text's; the layout checks measure the glyphs). Similar elements without text collapse into one row (`.dots > div.dot ×24`, with their joint box). In `--json`, each element is a row.

## Findings

Every check reports findings of one shape:

```json
{ "code": "text_overflow", "severity": "error", "time": [2.0, 3.5], "file": "chapters/02-problem/scene.html",
  "line": 12, "selector": ".caption", "rect": { "x": 240, "y": 860, "w": 1500, "h": 96 },
  "message": "…", "fix": "…" }
```

Only `code`, `severity` and `message` are always present. `time` is the span in seconds of the checked module's time; `file` is relative to the project root; `fix` names a concrete change. In text mode a finding prints as `error code (file:line, t=2-3.5s, .caption): message`, then `  fix: …`.

- `error`: fix it. The video is broken or will not render the same twice.
- `warning`: probably wrong. Fix it, or keep it on purpose and say why in your report.
- `info`: for your information; no change needed (for example `reel_outdated`: run `reel init`).

When something is meant to break a layout rule, opt out on the element instead of ignoring the finding: `data-allow-overflow` (overflow, clipping, off-canvas, safe zone), `data-allow-overlap` (overlapping or covered text), `data-hold` (a still stretch longer than 3 s, while the marked element shows). An opt-out on a span inside a sentence covers that span's words only. `reel guide findings` lists every code with its rule and threshold.

## Work loop

For one module:

1. Write `scene.html` and `scene.js`.
2. Run `reel lint <module>` and fix every error.
3. Run `reel check <module>` (or keep `reel watch <module>` running) until no errors are left; handle every warning.
4. Run `reel inspect <module> --at <t>` at the moments that matter, and `reel snapshot <module> --review`; open the sheets and fix what reads badly.
5. Run `reel diff` to confirm that only the frames you meant to change did. It compares with the last git commit, so it needs the project in a git repository (`reel` never creates one); commit each state you are happy with.

For a video of several chapters, with several agents:

1. One agent writes `reel.json`, `shared/tokens.css` (colours, type scale, fonts) and the root `scene.html` with one `<reel-scene>` per chapter (`reel add chapters/NN-name --duration <s>` for each), and decides what each chapter says and how long it is.
2. One agent per chapter runs the loop above on its own directory, `chapters/NN-name/`, and edits nothing outside it. Shared styles come from the tokens; a chapter that needs a new token asks for it.
3. The first agent then checks the whole video from the project root: `reel check`, `reel snapshot --review` (its cut strips show every seam), and, for a transition with `overlap="s"`, `reel snapshot chapters/NN-name --in-parent --range=-0.5,<s + 0.5>`.
4. Get a fresh review (below), fix its P0 lines and the P1 lines worth fixing, and check again.
5. `reel render` once `reel check` on the root reports no errors.

## Fresh-eyes review

You know what the video is meant to say, so you see that instead of what it shows. Before rendering:

1. Run `reel snapshot --review --json` on the root and note the `sheets` paths.
2. Run `reel guide review` and give its full output (pasted into its prompt), with the sheet paths, to a new subagent that has none of your context. Tell it to open each sheet. Give it nothing else: no code, no plan, no description of the video.
3. It returns lines like `P0 · t=4.2s · chapters/02-problem · caption cut off at the right edge → move it 120 px left`. Verify each line against `reel inspect` before acting, since the reviewer measures by eye. Fix every P0 and the P1s worth fixing, then snapshot and review again with a new subagent, until a review returns no P0.
