# reel: an agent video harness

A minimal framework for coding agents to make videos with React. A video is a React component whose output is a pure function of the current frame; `reel` captures it frame by frame in headless Chromium and encodes an MP4. The aim is that an agent writes little, predictable code and gets it right on the first try: the authoring surface is plain React, plain HTML elements and sixteen names from `reel`, and everything else is the web platform. Around that sit fast deterministic rendering, machine-readable checks, and cheap ways for the agent to look at frames. The first version of `reel` used its own module format (`scene.html` and `scene.js` in shadow roots, mounted by `<reel-scene>`, animated by GSAP); agents had to learn it and its pitfalls, so it is replaced (see Delivery). Out of scope: visual editors, style guidance beyond the motion defaults (see Authoring model: Motion defaults), asset catalogs, hosted rendering, and any command that searches, downloads or synthesises assets. `reel` is to be a standalone open-source project: it depends on no other video framework and copies nothing from one (see Scope: Borrow ideas, copy nothing).

## Scope

`reel` is a small React library, a renderer, checks, and tools to look at frames, behind one CLI.

### Ship seven components

**Chosen:**

| # | Component | Purpose |
|---|---|---|
| 1 | Authoring library | `Reel`, `Clip`, `Montage`, `useFrame` and a few pure helpers. See Authoring model. |
| 2 | Renderer | Headless browsers seek each frame, screenshot it, pipe frames to FFmpeg. See Rendering. |
| 3 | Audio | `<audio>` and `<video>` elements placed by their clip, mixed by FFmpeg, not captured from the browser. |
| 4 | Checks | Types, static lint, determinism, layout, contrast and timing, behind `reel check`. See Checks. |
| 5 | Eyes | `reel frames` (labelled contact sheets) and `reel inspect` (a frame as text). See Agent surface. |
| 6 | Preview | `reel preview`: a live viewer with a scrubber and timeline, for the user. |
| 7 | Agent instructions | A short `AGENTS.md` block and skills read on demand. See Project lifecycle. |

**Rejected:**
- A visual editor, telemetry, style presets, a block registry, media generation, cloud rendering.
- Re-checking on every save (`reel watch`): the agent gets findings from `reel check`, and tracking which clips a saved file touches is machinery for a loop the agent does not need.
- Motion assertions (`expect`): a concept the agent must learn; the measured checks stay.
- A review step in the default loop: see Agent surface: No review unless the user asks.

**Why:**
- Each component either is what the agent writes against or closes its feedback loop. The rest serves humans or adds steps.

### Borrow ideas, copy nothing

**Chosen:** write all code and all instruction text from scratch. Other tools are a source of ideas only: plain React as the authoring model, time counted in frames, a short router skill with topics read on demand, no self-review by default. `reel` uses its own names and signatures throughout.

**Rejected:**
- Depending on Remotion, or copying its code or skill text: its licence (`LICENSE.md` in `remotion-dev/remotion`, read on 2026-11-30) is source-available, requires a paid licence for companies with more than three employees, and forbids copying its code into a relicensed derivative.
- Reusing Remotion's API names and signatures so that agents' training transfers: user decision. Models learn a small, clean interface easily; what matters is that the interface is simple, not that it is familiar.
- Forking or vendoring HyperFrames: its code is shaped by its editor.

**Constraint:** an implementer does not read another framework's source while implementing the equivalent part of `reel`.

## Authoring model

A video is a React component that renders a `<Reel>`. Inside it, `<Clip>` places content in time and `<Montage>` plays clips back to back. A component asks for the current frame with `useFrame()` and computes what it shows from that number with ordinary arithmetic. There is no timeline object, no registration step and no build function: the component tree is the video.

```tsx
// src/video.tsx
import { Reel, Montage, Clip, fade } from "reel";
import { Intro } from "./scenes/intro";
import { Problem } from "./scenes/problem";

export default function Video() {
  return (
    <Reel width={1920} height={1080} fps={30}>
      <Montage>
        <Clip name="intro" frames={90}><Intro /></Clip>
        <Clip name="problem" frames={120} enter={fade()}><Problem /></Clip>
      </Montage>
    </Reel>
  );
}
```

```tsx
// src/scenes/intro.tsx
import { appear, useFrame } from "reel";

export function Intro() {
  const frame = useFrame();
  return (
    <div style={{ height: "100%", display: "grid", placeContent: "center", scale: 1 + frame * 0.0004 }}>
      <h1 style={{ ...appear(frame), fontSize: 120 }}>Costs rise every year</h1>
      <p style={{ ...appear(frame, 1), fontSize: 56 }}>and nobody notices</p>
    </div>
  );
}
```

### Plain React and HTML, sixteen names from `reel`

**Chosen:** the agent writes TSX with ordinary HTML elements, inline styles or plain CSS files, and imports only what the Interfaces section lists: `Reel`, `Clip`, `Montage`, `fade`/`slide`/`wipe`, `appear`, `useFrame`, `useReel`, `progress`, `lerp`, `ease`, `random`, `zoom` for footage (see Media: Footage timing), `caption` for captions from word timestamps (see Audio: Captions from word timestamps), and `cue` for the frame a word is spoken (see Audio: Scenes timed by their lines). Anything the web platform already does is done its way: media are native tags, assets are bundler imports, async work is Suspense (see below).

**Rejected:**
- The module format of the first version (`scene.html` + `scene.js`, `<reel-scene>`, shadow roots, `build(ctx)` adding tweens to a GSAP timeline): every part was something to learn, and each came with pitfalls that needed a rule and a lint code (self-closed `<reel-scene />`, `:host` animations, URLs built at run time, overlapping tweens).
- Plain HTML with one GSAP timeline per file: no build step, but it has no idiom for placing scenes in time, so `reel` would invent one again.
- GSAP as the animation vocabulary: its timelines are stateful objects that fit React badly. `ease` gives curves, including springs, as plain functions.
- Helpers for motion along a curve (a `path(d).at(distance)`) and for state that builds up (a hook that steps a simulation): asked for by an agent that wrote both by hand. CSS `offset-path` with `offset-distance` moves an element by arc length, and an SVG path element's `getPointAtLength` gives the point to code; a simulation is an array of every frame's state built once at module scope and indexed by the frame. Each is a few lines the skill shows (`diagrams`, `animation`), and the skill test runs them through `reel check`.

**Why:**
- User requirement: the agent writes very little code and it is predictable; no invented abstractions to learn.
- A pure function of the frame number is deterministic by construction, which is the property rendering needs.

**Cost:** a build step between a save and a frame (see Implementation: Vite serves the project), and `node_modules` in every project.

### Time is counted in frames

**Chosen:** every time in code and in the CLI is a frame number at `<Reel fps>`, the authoring rate: `frames`, `start`, transition lengths, `useFrame()`, `--at`, `--range`, finding spans. All of them are whole numbers except `useFrame()` in a render at another rate (see Rendering: Output frame rate): a 30 fps video rendered at 60 fps samples the same timeline twice as densely, so `useFrame()` returns 0, 0.5, 1, … and every length keeps its seconds. Output that a person reads shows seconds beside it (`f45 · 1.50s`). Thresholds that are about perception (read time, persistence) are defined in seconds in the finding catalog and converted with the fps.

**Rejected:** seconds, as the first version used: every boundary had to be rounded to a frame, and the plan carried a page of rules on how.

**Why:**
- User decision. A frame is what is rendered; integers need no rounding rules, and the number the agent wrote in the code is the number it passes to the CLI.

### `Clip` places content in time; `Montage` chains clips

**Chosen:**
- `<Clip start? frames name?>` shows its children on `frames` frames, starting `start` frames into the enclosing clip (default 0). Inside it, `useFrame()` counts from 0 at the clip's first frame. Clips nest. A clip is a block that fills its parent (`position: absolute; inset: 0`) and a stacking context of its own (`isolation: isolate`), later ones on top, so no `z-index` inside an earlier clip reaches above a later one; `style` and `className` pass through to it.
- `<Montage>` plays its `Clip` children back to back. Its children must be clips, and a clip in a montage takes no `start`.
- `enter={fade(n)}` on a clip in a montage starts it `n` frames before the previous clip ends and applies the transition to the incoming clip over those frames, eased as entrances are (see Motion defaults). Without `n` (`fade()`, `slide("left")`) the transition lasts the default length, shortened to fit: it leaves the previous clip at least one frame after that clip's own transition and stops a frame short of its own clip, so every clip shows whole at least once and a short clip does not fail `timeline_invalid` over a number the author did not write; when nothing fits, the clips cut. `fade` raises its opacity to its own (1 unless its `style` sets one), `slide(n, from)` moves it in from a side, `wipe(n, from)` reveals it from a side. The outgoing clip is untouched. Not on the first clip, and `n` no more than either neighbour's `frames`.
- `name` labels the clip in sheets, `inspect`, findings and the viewer's timeline, and `--scene <name>` selects it (see Interfaces: CLI). Names of clips that carry one are unique.
- A clip is parallel by default: two sibling clips outside a montage both start at 0. Only `Montage` chains.

**Rejected:**
- Clips that chain automatically when they are siblings: one component fewer, but a clip would behave differently depending on where it sits. User decision: keep it explicit.
- An explicit start on every clip: lengthening one scene would force edits to every later one.
- Naming it `Sequence`: Remotion's best-known component has that name and places its children at an absolute time, as `Clip` does here, so models trained on Remotion misread it; AGENTS.md also forbids Remotion's API names. "Montage" is the film term for shots edited in a row.

**Why:**
- Two components with no hidden rules cover layering and back-to-back playback.

### Lengths are derived where they can be

**Chosen:** `<Reel>` takes an optional `frames`. Without it, the video ends where its last direct child `Clip` or `Montage` ends. A `Clip` may likewise omit `frames` when its direct children include a `Clip` or `Montage` to derive it from. A montage's length is the sum of its clips' `frames` minus every `enter` overlap. Derivation reads the element's direct children only: a clip whose content is a component (`<Clip><Intro /></Clip>`) needs `frames`.

A clip that ends before a montage or clip inside it does, cutting it short, is a `timeline_cut` note. Invalid placement (a non-integer or negative number, a non-clip child of a montage, `start` or a first-clip `enter` in a montage, `enter` on a clip outside one, a length that cannot be derived (an empty `<Montage>` included: its message says to add the first clip), a duplicate name, `useReel()` outside `<Reel>`) is `timeline_invalid`.

**Rejected:** deriving lengths through components by rendering twice: the montage needs its children's lengths before it can place them.

**Why:**
- Nobody sums a video's length by hand, and a transition's overlap is never forgotten in it.

### Motion defaults: one entrance, one transition

**Chosen** (an agent's slideshow, below): the library holds one default for each part of motion, as a named constant in `src/lib/motion.ts`, and `appear` and the transitions use them when given no number.

| Constant | Value | Used by |
|---|---|---|
| `ENTRANCE_SECONDS` | 0.8 s | `appear` |
| `STAGGER_SECONDS` | 0.2 s between siblings | `appear` |
| `TRAVEL` | 2.6% of the frame's short side (28 px at 1080) | `appear` |
| `TRANSITION_SECONDS` | 0.6 s | `fade()`, `slide()`, `wipe()` without a length |
| `EASE` | quadratic ease-out, `1 − (1 − p)²` | `appear` and every transition |

- `appear(frame, order = 0)` returns a style, `{ opacity, translate }`: the element fades in and rises `TRAVEL` into place over `ENTRANCE_SECONDS`, starting `order × STAGGER_SECONDS` after order 0. Order 0 starts one step before frame 0, so on frame 0 it is a quarter of the way through its entrance (opacity 0.44): the video's first frame is not blank and needs no special case. An element that enters later in a scene shifts the frame, `appear(frame - 60)`: ordinary arithmetic, no third argument. It wraps nothing, so layout is unchanged; it is a pure function of its arguments and the video's fps and size.
- Time stays in frames in the API (`frame` in, `n` frames for a transition), but the defaults are seconds, converted at the video's fps (a transition's default rounded to whole frames, at least 1), so a default lasts as long at 24 fps as at 60. Both are continuous in the frame, so a fractional frame (a render at an output rate above the authoring `fps`, built separately) draws the state in between. Travel scales with the short side, so a 4K video moves as a 1080p one does. `<Reel>` writes its fps and short side to a module value (`motionScale`) as it renders, before its children: `appear` then needs neither a hook nor an fps argument. One video per page, as the runtime already assumes. `fade()` and the others only record that no length was given, so they can be called anywhere, at module scope included; the length resolves when the montage places its clips, inside `<Reel>`. `appear` resolves on every call. Called while no `<Reel>` has rendered yet (in the component that returns it, on its first render), it throws `timeline_invalid`: there is no value to read. Later calls there read the mounted video's values, which do not change while it is mounted; a hot update that changes `fps` in the preview can draw such a call once with the old value until the page reloads.
- The measured checks need nothing new: an entrance of 0.8 s moves on every sample and is shorter than the 1.5 s after which moving text is judged, and text below half opacity is not judged.
- The router skill opens with direction defaults (every element enters, siblings stagger, scenes join with a transition, something moves throughout, values interpolate, one idea per scene in large type), stated as defaults the user's wishes override, and every example, the scaffold included, follows them.

**Rejected:**
- An exit beside the entrance: a scene leaves through the next clip's transition, and an exit needs the clip's last frame, which a scene component does not know; `1 - progress(…)` covers the rare mid-scene exit.
- A wrapper component (`<Appear>`): it adds an element, which changes layout (grid and flex items, `gap`) and source lines in findings.
- A hook (`useAppear`): it cannot be called inside `map`, where staggered siblings are written.
- `appear(frame, delayFrames)`: every author picks a stagger, so they differ; an order index makes the stagger one constant.
- Defaults in frames: they would halve in seconds at 60 fps.
- Starting order 0 at frame 0: the first frame of a video whose elements all enter is one colour.

**Why:**
- Evidence (2026-11-30): an agent that read the skill wrote a 20 s talk-style video as a slideshow: hard cuts, no entrances, a value stepped between three positions, and `data-hold` on every scene, which the skill advertised beside `dead_stretch`. FFmpeg `freezedetect` found 16.0 s frozen; after two rounds of user feedback (staggered fade-and-rise text, crossfades: 0.86 s, 28 px, which the user liked), 13.0 s, then 9.7 s. A good entrance took a `@keyframes` rule and four delay classes, so no entrance was the cheap path. Agents copy examples more than rules.
- User requirement: one entrance duration, travel, ease, stagger and transition length, so a video is consistent; the entrance a little slower than 12–20 frames.

### Clips stay mounted; an inactive clip is hidden and still

**Chosen:** every clip is mounted when the page loads and stays mounted. Outside its frames a clip is `display: none`, and the frame its children read does not change, so they do not render again: before the clip starts they read its first frame (0), after it ends its last. Each clip subscribes to its own frame, not its parent's, so a seek renders only the clips whose frame changes: measured in slice R1, a seek of a 1,000-clip montage takes 0.4 ms (median), where clips that re-rendered with their parent took 6 ms. Media in the tree are therefore known before the first capture (see Media), fonts and images load once, and a hidden clip costs no layout, paint or render time.

**Rejected:** unmounting inactive clips: simplest, but the renderer could not know the video's media up front, and every clip would mount, load and decode again on each worker when its turn came.

**Constraint:** a `<video>` or `<audio>` that first appears after boot (rendered conditionally on the frame) cannot be extracted or mixed: `media_added_late`, error, with the fix "put it in a `Clip`".

### Async work is Suspense

**Chosen:** a component that needs data or a resource before it can draw suspends, as in any React app (`use(promise)`, a lazy import). The runtime wraps the video in its own Suspense boundary (around the default export, so the video component itself may suspend before it renders `<Reel>`; `<Reel>` has another around its clips, so a suspended clip leaves the stage in place) and treats the page as ready, at boot and after each seek, only when that boundary is not showing its fallback. Fonts and images need nothing: the runtime waits for them itself (see Media).

**Rejected:** a `reel` call that holds and releases the render: an API to learn, and a forgotten release hangs the render.

**Constraint:** a `<Suspense>` of the author's own shows its own fallback and is captured that way.

### What the runtime still does for the author

**Chosen:**
- CSS and Web Animations are paused and positioned on every seek, at the time of the enclosing clip's local frame, so a `@keyframes` animation written in a CSS file works.
- `random(seed)` is a pure function of its seed. `Math.random`, clocks and timers are lint errors (see Checks).
- The network is blocked (see Rendering: Only the project and the runtime are reachable).

**Why:**
- Each is a mistake an agent makes readily; the first is made to work, the others are caught at once.

### Text that fits its box: `data-fit`

**Chosen:** `data-fit` on an element gives its text the largest font size at which every line box of its text lies inside the element's padding box, from its own size (the `font-size` its styles give) down to `text_too_small`'s floor, 0.018 *S* in CSS pixels; it never grows text. Sideways, line boxes are what `text_overflow` measures, so an italic's overhang counts for neither; only text counts, so an image beside a label does not shrink the label. A rotated element is measured by the bounding boxes of its rotated box and lines, as the probe measures it, so rotated text in a box that clips can still be cut. The runtime (`src/runtime/fit.ts`) does it in capture's `settle`, after fonts and the frame's images (a decoded image can change the layout), and in the live page's `seek`, which is all the viewer calls. Before React renders a frame the runtime removes every fitted size, so a component that reads a size in an effect reads the authored one whatever the frame before. Then it takes each `[data-fit]` element that shows, forces a layout (which is what requests a font face), waits for `document.fonts.ready`, and searches: an estimate first (a line's width grows in proportion to its size, wrapped text's height about with its square), one try 5% beyond it, then bisection to 0.5 px. Bisection assumes text that fits at one size fits at every smaller one, which holds unless a size changes the layout around the text (a container query on it, a `text-indent` in `em`); there it may miss a size that fits. Should a size tried request a font no size before did (a container query on the text's size), it waits again and fits again. The size is an attribute on the element, `data-reel-fit="41.5px"`, which the one important rule of a stylesheet the runtime adopts reads (`font-size: attr(data-reel-fit type(<length>)) !important`): it beats the author's ordinary declarations and a paused `font-size` animation, and leaves the inline `style` React owns untouched, so removing the attribute shows exactly what the author's styles give. An author's important `font-size` inline or in a more specific rule still wins: when the fitted size does not take, the attribute is removed and the element left as authored. Text too long even at the floor keeps the floor, and `text_overflow` reports it; that finding's fix names `data-fit`, and what to do when the element has it. Descendants sized in `em` scale with it; fitted elements nested in one another are not fitted together. It fits the element's own box, so the box needs a size that does not follow its content: a fixed width and height, or a flex or grid item with `min-height: 0`. A line's content area (a range's rect, ascent to descent) is cut to the line height, so tight leading on display type does not count as overflow. Only HTML elements are fitted, and only their HTML text measured; SVG text is not. The floor is in CSS pixels; text scaled down on screen can still be `text_too_small`.

The fit is a function of the DOM the frame shows, not of the frames before: each fit starts again from the authored size, so two workers that reach a frame along different paths agree, and `nondeterministic_frame` compares exactly that. The live viewer fits on its seeks, so it shows what the render shows, except that a paused viewer does not fit again when an image decodes after the seek; the next seek does. An image that fitting itself reveals (a container query on the text's size) is not decoded before capture.

Measured 2026-12-03 (`window.__reel.seek` and `settle`, then a forced layout; mean over 300 frames, 1920×1080, Chromium 159, load average 130–170, so noisy): 8 fitted cards whose text changes on every frame, 3.2–7.4 ms per frame against 0.2–0.8 ms without `data-fit`; the same cards with still text, 3.3–5.4 ms against 0.2–0.5 ms; one fitted card, 1.4–1.9 ms against 0.2–0.7 ms. About 0.4–0.5 ms per fitted element per frame, which a frame's capture dwarfs. The first version, which measured `scrollWidth` against `clientWidth` and wrote inline sizes, took 3.0–3.6 ms for the 8 changing cards in alternating runs beside this one's 3.7–7.9 ms; plain bisection took about twice as long as the estimate.

**Rejected:**
- CSS `text-fit` (Chromium 159 parses `text-fit: shrink consistent`): it scales each line to the box's width only, so wrapped text still spills from a fixed height, and the computed `font-size` stays the authored one, which the probe reads for ink and size on screen.
- Container query units (`font-size: 8cqi`): they follow the box, not the text, so a longer string still spills.
- A wrapper component (`<Fit>`): an extra element changes grid and flex layout and source lines in findings, as for `appear`.
- A hook or ref callback (`useFit()`, `ref={fit}`): a hook cannot be called in `map`, and a ref measures at React's commit, before a web font has loaded, so the size would be the fallback font's: measured, a 400 px line in Inter fitted before the font loaded came out 427 px wide, and `reel check` reported `nondeterministic_frame`.
- Growing short text to fill the box: the size the author wrote is the design; a short label would turn huge.
- Bounds as attribute values (`data-fit="40 120"`): the authored size and the readable floor are the bounds the checks already use, so an agent has no number to choose.
- Writing the size to the element's inline `style`: React owns it, so a size React wrote that equalled the last fit was taken for the fit's own, and a `font-size` animation overrides inline declarations.
- `scrollWidth` against `clientWidth` as the test: it misses text pushed out to the left (`text-indent`), and counts an image beside the text.
- Remembering the last fit and skipping unchanged elements: a key that missed a change (a descendant's class, an ancestor's letter spacing) would make a frame depend on the frames before; the fit is cheap enough to redo.

**Why:**
- `text_overflow` is found only by a `reel check` round trip; text whose length the agent does not control (data, a typewriter, a translated line) should fit on the first try.

## Project lifecycle

A `reel` project is an ordinary npm project. `reel init` creates it and is also how an existing project is refreshed after upgrading `reel`; it never overwrites the user's own work.

### A project is an npm package that depends on `reel`

**Chosen:** the project root is the directory whose `package.json` lists `reel` in `dependencies` or `devDependencies`. The video is the default export of `src/video.tsx`. The CLI is the project's own install (`npx reel`), so the library the code imports and the CLI that renders it are one version. There is no `reel.json`: size and fps are props of `<Reel>`.

```
my-video/
  package.json           depends on reel, react, react-dom; devDependencies typescript, @types/react, @types/react-dom
  tsconfig.json          user-owned; "jsxImportSource": "reel", "types": ["reel/client"], "preserveSymlinks": true
  src/video.tsx          the video
  src/videos/<name>.tsx  or several, one per file; see Several videos
  src/scenes/intro.tsx   one file per scene
  src/styles.css         tokens, @font-face; imported by video.tsx
  public/                assets referenced by URL
  AGENTS.md              a short reel block
  .agents/skills/reel/   the reel skill; see below
  .reel/                 caches, sheets, findings.json (ignored)
```

The package is named `reel` and imported as `"reel"`. It is not published: the scaffold's `package.json` depends on it by an absolute `file:` path to the package directory of the CLI that ran `reel init`, so npm links that directory. The version ranges of React, React DOM, TypeScript and the React types are copied from `reel`'s own `package.json` (its peer, run-time and development dependencies); npm resolves them afresh, so a project may install newer versions within a range than `reel`'s lockfile holds. Whether the registry name is free matters only if the project is published, which is undecided.

`reel/client` declares, for `tsc`, what a project imports besides code: `*.css` (TypeScript 7 reports a side-effect import it cannot resolve, TS2882), and since slice R5 every image, footage and sound type Vite treats as an asset (`*.png`, `*.jpg`, `*.svg`, `*.mp4`, `*.webm`, `*.mov`, `*.mp3`, `*.wav`, `*.opus` and the rest of Vite's list) as the URL string Vite gives it. It is reel's file, not a declaration file in `src/`, so a later `reel` adds imports without editing user-owned files.

**Rejected:**
- `reel.json` as the root marker and settings file: a second place for what the code already says.
- A zero-install project in which the CLI supplies React and the types: no `npm install`, but editors and `tsc` would need generated paths into the CLI's install, and a project that adds one library becomes an npm project anyway.

**Why:**
- It is the layout every agent and editor already handles.

### Several videos: one file each in `src/videos/`

**Chosen:** a project may hold several videos (a 16:9 and a 9:16 cut, a short and a long version, versions with other text). Each `src/videos/<name>.tsx` is a video named `<name>`, its default export a component that returns a `<Reel>`; `src/video.tsx`, when present, is the video named `video`, so a project of one video is unchanged. The name `video` is `src/video.tsx`'s alone, so a name always means one file: caches and stored comments keyed by name cannot meet another file's, and the page maps a name to its file without listing the project. Names are up to 64 letters, digits, `-` and `_`, starting with a letter or digit (so `findings-<name>.json` fits a file name everywhere); another `.tsx` file name in `src/videos/`, `src/videos/video.tsx` included, stops every command (exit 2) naming the file. Videos are listed sorted by name. Content is shared the React way: components with ordinary props, in files outside `src/videos/`, that each video imports; a component reads the canvas with `useReel()` to lay out for its shape. User decision: flexibility, not schemas; no prop schema, props editor or metadata step.

Selection (`src/project/config.ts`): every command that opens a video takes `--video <name>`; a name that is no video is exit 2 with the names. Without it:
- `check` checks every video and `render` renders every video, one after another, each with all the workers: the two commands an agent runs to ask "is everything right" and "make the files", and after an edit to a shared component every video it reaches is checked. Types and lint run once, and every video's result holds them. With several videos the output is `{ videos: [{ video, …the one-video output }] }`, the text a part per video headed `video <name>:`, the exit code 1 when any video has an error; a video that does not mount is that video's findings, and the others still render. `--scene`, `--range`, `--at` and `-o` name clips, frames or a file of one video, so with several they need `--video` (exit 2).
- `frames`, `inspect`, `diff` and `audio` (for its frame keys) look at one video's frames: with several they exit 2 with `this project has 2 videos; name one with --video <name>: tall, wide`, `audio` before it starts analysing the file. One sheet of two videos' frames would mix sizes and frame numbers; the error costs one call and says what to type.
- `preview` serves every video; `--video` opens the viewer on one (see Agent surface: Viewer features).

Outputs per video do not collide. `src/video.tsx` keeps `.reel/findings.json`, `.reel/frames/` and `render.mp4`; `src/videos/<name>.tsx` writes `.reel/findings-<name>.json`, `.reel/frames-<name>/` and `render-<name>.mp4` (the `.gitignore` block ignores `/render-*.mp4`). The paths follow the file, not the count of videos, so adding a second video moves nothing of the first. `reel diff` keeps its base frames per video (see Checks: `reel diff`).

The page names its video: capture and the viewer load `/__reel/page?video=<name>`, whose module is `/__reel/entry/<name>.js` (see Implementation: Vite serves the project to the page).

**Rejected:**
- Named exports of `src/video.tsx`, one per video: one file grows with every version, a finding about "the default export" has no file of its own, and the module that holds the shared parts holds every video too.
- A list of videos in `package.json` or a config file: a second place for what the files already say (as `reel.json` was).
- Every command over every video without `--video`: `frames` would write two sizes' sheets for one look, `inspect` and `diff` take one frame number, which means a different moment in each video.
- Requiring `--video` everywhere: after an edit to a shared component the agent would have to remember to check each video in turn; `check` and `render` over all is what it wants there.
- Prop schemas, a props editor, per-render props from the command line: user decision; a variant is a file of a few lines that passes other props.

**Why:**
- A new video is a new file of a few lines, and every tool (types, lint, the viewer, git) already handles files.

### `reel init` scaffolds and refreshes

**Chosen:** `reel init [dir]` in a directory without a `reel` project writes the files above and runs `npm install --prefer-offline --no-audit --no-fund`, its output on stderr so `--json` stays one document. In an existing project it refreshes what `reel` owns and creates what is missing; it installs only when Node cannot resolve `reel`, `react` and `react-dom` from the project (hoisting in an npm workspace counts), so running `init` again finishes a project whose install failed. It prints what it changed (`--json`: `{ changes: { path, action }[] }`, `action` one of `created`, `updated`, `unchanged`, `removed`). Ownership is as before:

| Tier | Files | On refresh |
|---|---|---|
| reel-owned | `.agents/skills/reel/`, `.reel/` | Replaced. Each skill file carries a "generated by reel, do not edit" comment, right after `SKILL.md`'s frontmatter, which agents require on the first line. A skill file this `reel` no longer ships is removed. A file without the comment is refused, not replaced or removed. `init` writes nothing into `.reel/`. |
| Shared | `AGENTS.md`, `.gitignore` | Only the marked block is rewritten (`<!-- reel:begin -->` … `<!-- reel:end -->`, `# reel:begin` / `# reel:end`); content outside it is kept. |
| User-owned | `package.json`, `tsconfig.json`, everything under `src/` and `public/` | Created once if missing; never modified. |

Refresh rules (`src/project/init.ts`, kept from the first version): every check before the first write, atomic writes, a no-op writes nothing, whole-line markers, refusal on broken markers or a path taken by something else, scaffold content (`src/`, `public/`) only in a new project. `package.json` is written last, so a run interrupted before it is a new project again and is finished by running `init` again. `init` refuses two managed paths that are one file (a link), a link to nothing on a path it writes, a directory on such a path that links out of the project, a reel-owned file or `.gitignore` that is a link (Git does not read a linked `.gitignore`), a shared file linked to a user-owned file, a shared file that is not UTF-8, and a new project inside a `reel` project (looked up from the real path), naming the project; it refuses a directory whose `package.json` does not depend on `reel`, naming the dependency to add: it never edits a user-owned file. The `.gitignore` block ignores `node_modules/`, `.reel/`, `/render.mp4` and init's temporary files.

`reel init --bare [dir]` writes the same files but the scaffold's video without its example scenes (`templates/bare/` instead of `templates/project/`): `src/video.tsx` is a 1920×1080, 30 fps `<Reel>` holding an empty `<Montage>` with a comment saying what goes in it, `src/styles.css` holds the tokens and the `body` rule only, and there is no `src/scenes/`. It type-checks; `reel check` reports one error, `timeline_invalid` at the `<Reel>`'s line: "the video has no clip yet: its <Montage> is empty", fix "add the first scene inside the <Montage>: <Clip name="…" frames={…}>". Like all scaffold content the flag matters only to a new project: on an existing one `--bare` is a refresh, and it never removes or rewrites a scene or `src/video.tsx`.

**Rejected:**
- A placeholder clip so the bare project passes `reel check`: a placeholder that passes clean must show something and move, which makes it an example scene again, and an agent deletes it as it deleted those. A video of no frames cannot render, so the honest result of the bare state is the error that names the first thing to add.
- No `src/video.tsx` at all: every command stops at "no video" instead of a finding with a fix, and the agent writes the `<Reel>` boilerplate from the skill.

**Why:**
- Agents that made a video from the default scaffold deleted its scenes first. The example still teaches a first video, so it stays the default.

Measured in slice R2 (machine of the Rendering section, wall time of `reel init` on a new directory, npm 11.19): 0.69–0.72 s with npm's cache warm, 2.9–3.2 s with an empty cache. Nearly all of it is `npm install`; writing the files takes milliseconds. Without `--prefer-offline` a warm run took 0.70–1.26 s: npm revalidates cached metadata with the registry.

**Rejected:**
- A separate `reel update`.
- Recording the `reel` version in the project and reporting drift (`reel_outdated`, `cli_outdated`): the installed package is the version.

### Instructions are a short `AGENTS.md` block and a skill read on demand

**Chosen:** `reel init` writes two things.
- An `AGENTS.md` block of about fifteen lines: what the project is, the loop (write, `reel check`, look with `reel frames` and, at chosen frames of one scene, `reel frames --scene <name> --at`, motion with `reel inspect --range` and sound with `reel audio`, the render when asked), and where the skill is.
- A skill in the project, at `.agents/skills/reel/` (user decision): `SKILL.md`, a router of about 300 words of prose besides its example (the authoring model in one example, the direction defaults in about 100 words, the sixteen names, the commands), and one file per topic that the router points to: `animation`, `timeline` (clips, montages, transitions), `media`, `fonts`, `canvas-3d`, `captions`, `diagrams` (motion along paths, looping flows), `videos` (several videos from one project), `findings` (the catalog), `review`, and one per kind of asset (`sound-effects`, `voiceover`, `icons`). Each topic opens with one line saying when to read it.

All text is written for `reel`; none is taken from another tool. Sources are `templates/skill/` and `templates/blocks/AGENTS.md`. Every code example whose first line names a project file (`// src/video.tsx`) is an example an agent copies, so `test/skill.test.ts` writes each topic's examples into a project (scenes without a video, `src/video.tsx` or `src/videos/*`, get one clip each; sound and footage the examples name are made with FFmpeg) and requires `reel check` to report nothing; it also requires `findings.md` to list exactly the codes of `src/checks/findings.ts` and the router to link every topic. Fragments without a file name (a three.js scene, placement inside `<Reel>`) were run by hand in slice R7.

**Rejected:**
- The whole manual in the `AGENTS.md` block (3,391 words in the first version): loaded into every session, most of it unused in any one.
- `reel guide <topic>`: the same disclosure, but a command to learn; a file the agent opens needs none.
- A skill installed into the user's agent setup: the user's setup stays untouched; the skill ships with the project.
- A `CLAUDE.md`: user decision; one instructions file.

**Why:**
- The agent pays context only for the topic at hand.

### Instructions teach only verifiable rules

**Chosen:** the skill covers the authoring model, the commands, how to read findings, the direction defaults of Authoring model: Motion defaults, and only those craft rules a check enforces or that follow from how rendering works. Each rule names its finding code; the direction defaults are measured by the still share of the evals.

**Rejected:** guidance on style (palettes, typefaces, layout taste): the taste layer this project drops. Motion was rejected with it at first; the slideshow evidence in Motion defaults showed that without it agents make slideshows.

## Audio

Music, voice and effects are `<audio>` elements, and footage brings its own sound; the enclosing clip places each in time, and FFmpeg mixes them at render. `reel audio` gives the agent timing data to align with, and a file's duration, peak (time and dBFS of its loudest sample, which is where a one-shot effect hits) and integrated loudness in LUFS, so the agent places and levels an effect without hand-written FFmpeg filters. Inside a project it gives each time also as a frame, the number the agent writes into `start` or `frames`. `peak` and `loudness` are absent for silence; a clip shorter than the loudness meter's windows is measured over several plays. Without a file, in a project, it reports how the video's mix sounds (see Ears for the mix), since the agent cannot hear it.

### Beats in-house, word timestamps via optional whisper.cpp

**Chosen:**
- Beats: FFmpeg decodes to raw PCM; `reel` detects onsets and estimates tempo itself. No extra dependency.
- Video sound: a `<video>` without `muted` contributes its audio track, trimmed by its `#t=` fragment and played at its `data-speed`, to the mix.
- Word timestamps: whisper.cpp's `whisper-cli` when on `PATH` (else in the whisper home, below), using `-l auto` (whisper-cli assumes English and writes other speech as English words; an English-only model ignores it, verified with v1.9.5 on `ggml-tiny.en.bin` and a German line on `ggml-tiny.bin`), `-ojf` (`--output-json-full`, token-level timestamps) with `-ml 1 -sow` (one word per segment), `-np` and `-of` into a temporary directory. Flags verified against `examples/cli/cli.cpp` in `ggml-org/whisper.cpp` (latest release v1.9.6). When it is missing, `reel audio` returns an `info` finding saying word timestamps are unavailable.

**Beat method** (`src/audio/beats.ts`), the simplest that met the bar on test material:
- FFmpeg decodes the first audio stream to mono 22.05 kHz float PCM on a pipe.
- Onset envelope: spectral flux over 40 mel bands (512-sample Hann window, 128-sample hop, 5.8 ms), on `log(1 + 10·x)` of band magnitudes scaled by the file's peak; minus its local mean over ±0.25 s. Mel bands, not FFT bins, so broadband hi-hats do not outweigh kicks; mild compression, so a hi-hat stays weaker than a kick.
- Tempo: autocorrelation of the envelope over 60–200 BPM. The fastest strong peak (≥ 0.5 of the strongest) is the pulse, since steady material correlates equally at every multiple of it. If every other tracked beat is under half as strong as both its neighbours, the tracker is on off-beats and the period doubles. No pulse (peak below 0.15 of lag 0: silence, noise, speech) gives `beats: []` and no `tempo`.
- Beats: dynamic programming over the envelope (Ellis 2007), penalising intervals that deviate from the period; beats at either end that land on no onset are dropped. `tempo` is fitted to the beat times.
- Tempos outside 60–200 BPM are reported at their double or half.

**Words** (`src/audio/words.ts`): FFmpeg converts the input to the 16 kHz mono WAV whisper.cpp reads, so any format FFmpeg decodes works. Each non-empty segment is one word, `{ text, t0, t1 }` from its `text` (trimmed, punctuation kept) and `offsets` (ms). The model's non-speech annotations (`[BLANK_AUDIO]`, `(upbeat music)`) are dropped.

**Model:** whisper.cpp needs a ggml model file, which `reel` does not ship or download. `reel audio --model <path>` names it; otherwise the `REEL_WHISPER_MODEL` environment variable; otherwise `model.bin` in the whisper home. `whisper-cli` without a model is the same `info` finding, naming all three. A model path that does not exist is exit 2.

**Whisper home:** `$XDG_CACHE_HOME/whisper.cpp`, else `$HOME/.cache/whisper.cpp` (from the environment only, so a test's own environment sees none), holding `whisper-cli` and `model.bin`. reel and `reel doctor` look there after `PATH` and the model settings. The skill's install script (voiceover.md, "Word timings": `brew install whisper-cpp`, else a v1.9.6 build with CMake, about a minute, and `ggml-base.bin`) puts both there: an agent's shell does not keep a `PATH` or variable from one command to the next, and an agent that found whisper.cpp missing stopped at that dead end. The finding's `fix` and `reel doctor` point at the script; reel itself still downloads nothing.

**Frames** (slice R5, `src/cli/commands/audio.ts`): in a project, `reel audio` mounts the video once, while the file is analysed, to read its fps, a prop of `<Reel>`; it adds about 0.4 s (measured in slice R5) and touches no footage, so a broken video cache cannot fail it. A time *t* becomes the nearest frame, round(*t* · fps), so a clip placed there starts within half a frame of it; the duration becomes the frames that hold the whole sound, ceil(samples / rate · fps), from the exact sample count, not the duration rounded to the millisecond. Every analysis decodes on the mix's clock (`aresample=async=1:min_hard_comp=0.001:first_pts=0`, see The mix), so a sound that starts after its container's start, or has gaps, is timed as the render plays it; a peak's frame comes from its sample, not from its time rounded to the millisecond. The JSON adds `frames` and `fps` beside `duration`, `peak.frame`, `beatFrames` beside `beats` and `f0`, `f1` on each word; text shows `f45 · 1.50s`. Outside a project the output is unchanged. A video that does not mount gives its findings and no frames.

**Rejected:**
- Requiring Python tools such as aubio or faster-whisper: better beat detection, but a second runtime.
- Reading the fps from `src/video.tsx` without mounting it: it is often a constant or an expression.

**Cost:** rougher beat detection than dedicated libraries.

### Captions from word timestamps

**Chosen:** one pure function, `caption(line, frame, chars = 32)` (`src/lib/caption.ts`). `line` is one audio file's `reel audio --json` output, imported as it is: its `words` (frames counted from the file's start) and the `fps` they were timed at, which the grouping's seconds are converted with. It groups the words into captions and returns the one showing at `frame`, or `null`: `{ words: string[], active, start, end }`, `active` being the index of the word whose `f0` has passed most recently (so it stays lit through a pause), `start` and `end` the frames the caption shows from and until (exclusive). The author styles it with plain JSX. The words reach the code as a file: `npx reel audio public/voice/01.wav --json`, redirected to a `mktemp` file beside the destination (so the move is a rename) and moved to `src/voice/01.json` only when its `words` are not empty, then imported; the agent never pastes them into its source or reads the JSON. Not redirected into the imported file itself: the shell truncates it first, and `reel audio` mounts the video to read its fps, which then fails; and a run without whisper.cpp exits 0 without `words`, and silence or music with `words: []`, either of which would replace a working transcript and, with no last word to size the clip by, stop the video mounting (found in review).

Grouping, at the line's fps:
- A caption starts on its first word's `f0`. It shows until the next caption's first word, or until the later of half a second past its last word and its read time, when that comes first: a silence hides it.
- Read time is `line_too_brief`'s 0.5 s + 0.3 s per word, without the check's 0.75 allowance, with words counted as the check counts them (`src/lib/read.ts`, which both import: `one-two-three` from one timestamp is three words), so a caption ends only once it has been readable that long.
- Once readable, a caption ends after a word ending a clause (`.,!?;:…`, closing quotes allowed) or before a silence of 0.3 s or more; at any point it ends when the next word would take it past `chars` characters (words joined by spaces). A word longer than `chars` is a caption of its own, and words starting on the same frame are never split (two words 10 ms apart round to one frame; a cut between them shows the second before it starts, or ends a caption on its own first frame, so it never shows). So only `chars` or a clip that ends first can make a caption brief, and the check reports it: the fix is a larger `chars` or a longer clip. The last caption outlasts its audio by up to its read time, so the skill ends the clip with it: `Math.max(line.frames, caption(line, lastWord.f0).end)`, at module scope, with the same `chars` as the captions (the skill keeps it in one constant).
- The grouping is computed once per words array, fps and `chars` (a `WeakMap` on the array, which an imported JSON module keeps), so each frame costs one scan of the captions.

Measured on whisper.cpp's `jfk.wav` transcript at 30 fps (`test/lib.test.ts`): four captions of 6, 7, 8 and 1 words; `test/fixtures/captions` (a 1080×1920 short of those words, highlighted word by word) passes `reel check`, and with `chars` 10 yields five `line_too_brief`.

**Rejected:**
- A caption component with styling props: a vocabulary to learn, and styling is what plain JSX already does.
- Grouping in `reel audio` (a `captions` key): `chars` would be fixed when transcribing, and the JSON would carry the words twice.
- Reading the fps from `<Reel>`, as `appear` does, with the words alone as the argument: a call before `<Reel>` renders has no fps, so the clip that holds the captions could not be sized to the last one's end, and fixed padding (a second past the audio) still cut a fast last caption short (found in review).
- Two functions, one that groups and one that looks up a frame: one call per frame is all a component needs; the cache makes it as cheap.
- Pages of a fixed word count (one to three words, common in short-form video): at speaking rates those show for under a second and fail `line_too_brief`.

**Why:**
- Captions are a top use of word timestamps in short-form video, and getting both read time and the word highlight right from raw words is arithmetic an agent gets wrong on the first try.

### Scenes timed by their lines, elements cued to spoken words

**Chosen:** no new prop or hook. A scene's length is `LEAD + line.frames + TAIL` from the line's imported `reel audio --json`, which already gave `frames`; the skill's recipe (`templates/skill/voiceover.md`, step 6) writes it out. One pure function, `cue(line, phrase, nth = 1)` (`src/lib/cue.ts`), returns the `f0` of the line's word on which `phrase` starts for the `nth` time, a frame of the line's audio; the author adds the frame the line starts in its scene and passes the sum to `appear` or `progress`.
- Matching: the phrase and each word's `text` are split into lower-case runs of letters and digits (NFC; accents kept, since they tell words apart), and the phrase's runs must follow each other in the line's. So `"rise"` finds `Rise,`, `"next one"` finds the two words in order, `"talk"` finds `Push-to-talk` from one timestamp, and `nth` picks between repeats.
- A phrase the line does not say `nth` times, an empty phrase, an `nth` that is not a whole number from 1, or a line without `words` (transcribed without whisper.cpp, or silence) throws `TimelineError`: the video does not mount, with `timeline_invalid` quoting up to 120 characters of what the line does say, or, without words, how to get them. A cue never falls back to a guessed frame. The finding has no line: a pure function has no JSX source; the message names the phrase.
- `line`'s type requires `fps`, which every `reel audio --json` in a project has, and makes `words` optional: a transcript without words then type-checks and reaches the error that says how to get words, not TypeScript's "no properties in common".
- The skill writes every line's JSON to a temporary `src/voice/.<name>.new` and moves them all into place only when every `reel audio` exits 0, without requiring `words` (as captions do): the scene's length needs only `frames`, and a missing word is the clear error above. All or none, because each run mounts the video: a moved transcript that lacks a cued word would stop the next line's run from mounting and leave it stale (found in review).

Measured: `test/fixtures/voice-cues` (two scenes from whisper.cpp transcripts of `voice.mp3` and `jfk.mp3`, a line of text on "next one" and on the second "ask") passes `reel check`; `reel inspect` shows the text absent at f98 and in at f110, the word starting on f105 of the video. The same fixture with an unspoken word is one `timeline_invalid`.

**Rejected:**
- A `fit="audio"` prop on `Clip` with `lead`/`tail`: a clip would have to read its `<audio>` child's length before it renders, and the JSON already holds the number; a prop is one more thing to learn for an addition.
- A `useCue(word)` hook reading the line from context: it needs a provider tying a clip to a transcript, and a hook cannot be called where the clip's length is computed. A function of the imported data works in both places.
- Estimating a word's time from its share of the line's characters: the fragile guess this replaces.
- Accepting word timings from a TTS step: none of the three routes the voiceover topic names returns them (Kokoro through sherpa-onnx, Gemini and OpenAI speech give audio only), so there is nothing to accept yet. A provider that does can write the same `words` into the JSON.

**Why:**
- Agents made narrated videos by writing durations into a file by hand and guessing word times from text position, redone after every text change. With the line's JSON imported, a text change is one re-run of `reel audio`; every length and cue follows.

### The mix: placed by clip, summed, AAC in the MP4

**Chosen** (slice 6, ported in slice R5: `src/render/audio.ts`, `src/media/clips.ts`):
- **Placement.** Every `<audio src>`, and every `<video src>` without `muted`, from `window.__reel.media`. A sound starts on its enclosing clip's first frame, from its fragment's start (`#t=4`: 4 s into the file; default 0), and is cut where the clip stops showing (its window cut by its ancestors') or at the fragment's end (`#t=4,9`), whichever is first. A medium outside every clip plays from frame 0. A video's sound and picture use the same arithmetic (`sourceTime` in `src/runtime/frames.ts`), so they agree. A component used in two clips plays its sound twice. `data-volume` is a linear gain, default 1, or a gain over time (see Volume over time and loops below). `data-loudness` levels a track to an integrated loudness before `data-volume` scales it (see Loudness per track below). `<audio loop>` repeats it until its clip stops showing (see below). `data-speed` plays the file that many times faster, its pitch kept (FFmpeg `atempo`, chained for rates below 0.5); a hold (`data-hold`) is silent: the sound stops where its source does (see Media: Footage timing).
- **`--range a-b`** moves the mix's origin to frame *a*: a track that started earlier starts at 0 from the matching point of its file, and everything ends with the last frame. The soundtrack is padded or trimmed to exactly the video's length.
- **`--scene <name>`** renders the video's frames on which that clip shows, so the mix holds everything audible on them, from the clip's first frame. The first version played only a module's own audio, since a module rendered alone was a page of its own; a scene is now frames of one video, and its pixels show every clip visible on them, so its sound does too.
- **Mixing.** One FFmpeg pass with the concat of the video segments: each track is read with an input seek up to 1 s before the point it plays from, since a decoder is not exact right after a seek (an MP3 lost a click 27 ms past the seek point, found in slice R5), and its decoded samples are trimmed at that point (`atrim=start_sample`); `aresample=async=1:min_hard_comp=0.001:first_pts=0` turns its timestamps into samples, so a sound stream that starts after its container's start (the origin the video frames use) or has gaps gets silence there (the default `min_hard_comp` of 0.1 s left a 40 ms gap unfilled, pulling the rest of the track early: found in slice R5); then it is converted to 48 kHz stereo, scaled by its volume (a gain over time: see below) times its levelling gain and delayed to its start in samples; `amix` sums them with `normalize=0`, so a voice keeps its level when music joins it, and `alimiter` (limit 0.98, latency compensated, no auto level) catches only the peaks where the sum would clip. AAC-LC at 192 kb/s, muxed with the video stream copied. A render with no tracks has no audio stream.
- **Findings.** A missing file is `missing_file`; one FFmpeg cannot read, one whose audio stream holds no samples (a header-only WAV: ffprobe reads its first packet) or whose first frame FFmpeg cannot decode (a codec it does not know still has packets, and would fail the whole mix), or a `<video>` without `muted` whose source has no sound, is `media_unreadable` (fix: add `muted`), at the element's JSX line. The track is left out and the render finishes with exit code 1. Files are checked while frames are captured.

**Volume over time and loops** (`src/runtime/media.ts` reads them, `src/media/clips.ts` places them, `src/render/audio.ts` mixes them, `src/viewer/audio.ts` plays them):
- **Points in the attribute.** `data-volume="0:0 15:1 270:1 300:0"`: `frame:gain` pairs separated by spaces or commas, whole frames from the clip's first frame (from frame 0 outside every clip) rising strictly, each a safe integer, gains from 0 to 1000 (+60 dB: far above any real level, and low enough that a line between points stays finite; a constant gain has the same range). The gain is linear between points and holds before the first and after the last; a plain number is a constant gain. The mix is read once at boot and built by FFmpeg, so the gain must be readable then, not computed per frame; points in the attribute the agent already uses are readable at boot, need no new name in the library, and are what a fade or a duck is: a fade-out at the end is the clip's last frame and the one where it starts; ducking under a line is four points around the line's clip. Frames, not seconds, because every other time the agent writes on the timeline is a frame and the line's frames come from `reel audio`. Anything else (`0:1 0:0`, `1.5:1`, `0:-1`, `0:1;5:0`) is `timeline_invalid` at the element's line.
- **Placement.** `audioTracks` turns the points into seconds from the track's start (`AudioTrack.volume`), so a range or scene that starts inside the clip shifts them with the track; `gainAt` reads a track's gain at a time, for the viewer.
- **Mixing a gain.** A constant is `volume`; points are an `aeval` of the line through each stretch, exact per sample (`volume` with `eval=frame` steps once per audio frame, 21 ms). The stretch is picked by a balanced tree of `if(lt(t,…))`: evaluated per sample and channel, a chain of eight points cost 0.45 CPU-s per minute of track, the tree 0.32 (measured in this change; the constant `volume` 0.07, the AAC encode about 1).
- **Loops.** `loop` on an `<audio>` (the standard attribute, which React writes) repeats its fragment, `#t=a,b`, or from `a` to the file's end without one, until its clip stops showing; the fragment's end no longer stops it. `AudioTrack.loop` holds the stretch, and `from` counts on past its end unwrapped. The mix reads the stretch from its start (seek and preroll as above, `-t` to its end when it has one), `atrim`s it, repeats it in memory with `aloop=loop=-1:size=2^31-1` (`aloop` keeps what it got when its input ends before `size`, so reel needs no file length), then trims from `from` − `a` on: the same offset the viewer wraps with `sourceAt`, `a` + ((`from` + *t* · speed − `a`) mod length), its length from the fragment or the element's `duration`. Holding a 3-minute stretch takes about 70 MB; skipping 100 s into a loop costs nothing measurable; a 20 s bed looped over a minute took 1.15 CPU-s with the encode, less than a 60 s file played once (1.26).
- **Footage does not loop.** `loop` on a `<video>`, with or without `src`, is `timeline_invalid`: the viewer plays footage natively and capture shows its frames once, so the two would differ; repeat footage with clips.

**Loudness per track** (`src/runtime/media.ts` reads it, `src/audio/track.ts` measures it, `src/render/audio.ts` applies it). Lines recorded or synthesised at different levels, or a bed and a voice from different sources, otherwise each need FFmpeg's `loudnorm` run by hand before they are placed (an agent reported doing so for every line of a narrated video).
- **The attribute.** `data-loudness="-16"` on an `<audio>` or a heard `<video>`: the integrated loudness, in LUFS, the track has in the mix at `data-volume` 1. A number above −70 (BS.1770's absolute gate: nothing quieter has a loudness) and at most 0; anything else is `timeline_invalid` at the element's line. The same `data-` style as `data-volume` and `data-speed`, read once at boot.
- **One static gain.** The gain is target − measured, in dB, where measured is the BS.1770 integrated loudness (`src/audio/loudness.ts`) of what the track plays: its trim, tempo and loop as `trackChain` decodes it, before any gain. A constant gain keeps the line's own dynamics, so it sounds as recorded, only louder or quieter, and what `reel audio` reports is what renders. A track with no loudness (silence) keeps its level and reports no gain.
- **Measured as placed over the whole video.** `audioTracks` over all the video's frames, matched to the track by its element: a `--range` or `--scene` render, and `reel audio --scene`, give a track the same gain as the full render, so a scene sounds as it does in the video.
- **With `data-volume`.** The levelling gain multiplies the volume, constant or over time: `data-loudness="-28" data-volume="0:1 20:0.3"` ducks a bed levelled to −28 LUFS. The measurement is before the volume, so a fade or a duck does not move the level the track is levelled to.
- **Peaks.** A static gain may raise a track's peaks past full scale. The mix's limiter holds the sum under its ceiling, as it holds any loud sum, and `mix_overload` reports a cut over 3 dB with the `data-volume` that clears it; the fixture voice levelled to −16 LUFS peaks at about −3.5 dBFS, under the ceiling.
- **Render.** Before the mix is built, while frames are captured, each levelled track that plays in the render is decoded once, as placed over the whole video, through `trackChain` (`trackLevels`, in parallel, after the files are checked once) and its gain put into the track's `volume`/`aeval` filter. A video without `data-loudness` decodes nothing more. **`reel audio` and `reel check`** measure it from the decode they already make (the analysis applies each track's gain itself, per sample, with `gainAt`, as the filter does), and decode a track again only when `--scene` cuts it. Measured on an Apple M6 (12 cores, macOS) with eight 4 s lines recorded 23 LU apart and a 35 s bed, 1,040 frames at 1280×720, three runs each: `reel audio` 0.76–0.78 s before this change, 0.78–0.80 s after it without `data-loudness`, 0.81 s with every track levelled; the render 6.6–7.0 s either way, the measuring hidden by the capture. The lines, at −37 to −14 LUFS as recorded, all report −16 LUFS, and the mix −16 LUFS in the encoded MP4.
- **Report.** `reel audio` gives each levelled track's `gain` in dB beside its loudness, which is then the target.

**Rejected (loudness):**
- FFmpeg's `loudnorm` in the mix: one pass is dynamic, riding the gain through the line, which changes how it sounds and differs between a scene and the whole; two passes would decode each track twice per render for what one measurement gives.
- Measuring the stretch a scene or range plays: the same line would play louder or quieter depending on what was rendered.
- A true-peak ceiling per track: the mix's limiter already holds the sum, and `mix_overload` tells the agent when it works too hard.
- Applying it in the viewer: the viewer reads no file's loudness, and its volume caps at 1. It plays a levelled track at the file's own level (see The viewer).

**Rejected:**
- A per-frame volume callback: the mix is built once by FFmpeg, not per frame, and a function cannot be read at boot.
- A library helper that writes the points (`fadeOut(frames)`): one more name for what four numbers say; the points are short enough to write.
- Decibels for points: the constant gain is linear and the skill already gives levels as linear gains.
- Splitting a loop into one input per repeat: more inputs, and the mix would need the file's length.
- Opting a video's sound in with `data-audio`, as the first version did: in a browser a `<video>` is heard unless `muted`, which agents already know. Footage without sound and without `muted` is a finding, so the default cannot hide a mistake.
- `amix`'s default normalisation: it divides by the number of inputs, so every track gets quieter when another starts.
- A plain sum without a limiter: overlapping loud tracks clip harshly.
- Capturing audio from the browser: not deterministic, and the clock is frozen.

### Ears for the mix: `reel audio` without a file, findings in `reel check`

The agent cannot hear the render. It needs to know, cheaply and without encoding, whether the voice is clear, where the sum is too hot and where sound stops.

**Chosen** (`src/audio/mix.ts`, `loudness.ts`, `voice.ts`):
- **One decode, the mix's own.** Each track is decoded by FFmpeg through `trackChain` in `src/render/audio.ts`, the filter chain the render's mix uses (trim, tempo) before its gain and its delay to its start, to 48 kHz stereo floats on a pipe (`decodeTrack` in `src/audio/track.ts`), levelled to its `data-loudness` from those samples, scaled per sample by its gain (`applyGain`: `gainAt` times the levelling gain, as the mix's `volume` or `aeval`), and placed at its start sample here. Any gain the mix applies, constant or changing over time, is heard here as in the render. Voices and the other tracks are summed apart in memory, before the limiter, so a voice is compared with the real sum of the rest; nothing is encoded and no frame is captured. Tracks decode in parallel, one FFmpeg per track. A held `<video>`'s sound stops with its picture, as in the mix: `reel audio` probes the picture's end of each heard held video (no frames extracted; a picture it cannot read is `media_unreadable` and its placement is left out, as capture leaves it out), `reel check` has it from its sweep. With no track placed, nothing is decoded or allocated.
- **Measures.** BS.1770 K-weighted power summed into a running total per sample, so any stretch's energy is one subtraction: 100 ms blocks for momentary loudness (400 ms) and the findings; integrated loudness, of a track, a segment or the mix, over its exact samples, gated as the standard gates it over complete 400 ms windows (a stretch shorter than one window has its plain K-weighted level). Each block's sample peak of the sum: where it exceeds the limiter's ceiling (0.98), the limiter must cut at least the excess. That is the cut the peaks demand, not the limiter's attack and release around them.
- **`reel audio` without a file**, in a project, for the video or `--scene <name>`: the mix's loudness and pre-limiter peak; per track its file, JSX line, the frames from its first to its last audible sample (none for a trim past its file's end), loudness, peak, the gain in dB that levels it to its `data-loudness`, whether it is a voice and whether its sound ends a second or more before its clip does; segments starting where the clips directly inside the scope start (inside its only clip when it has one), each with its loudness and the voice's lead over the rest; limiter cuts of 1 dB or more; silences (under −60 LUFS in 100 ms blocks) of 48,000 samples or more, judged whenever any track is heard, however quietly, each naming a track that ran out into it; and the mix findings. Text is one line per track, segment, cut and silence. It mounts the video once for its clips and media, as `reel audio <file>` does for the fps.
- **`reel check`** runs the same analysis while frames are captured and adds its findings; with `--range`, over those frames, as a render of the range mixes them, so a sound outside them is neither checked nor measured; not with `--at`, which checks frames, not sound (its files are not checked either).
- **Voice detection** without markup (`isVoice`, on the first 20 s of the track as written, before its gain, over the whole video, matched by its element, so `--scene` cutting a line short does not change the verdict; mixed to mono at 8 kHz): speech glides in pitch almost all the time while a note holds one, and it pauses between words where music under a song does not. A track is a voice when at least 30% of its 10 ms frames are pitched (normalised autocorrelation over 70–400 Hz ≥ 0.6, the lag interpolated), at least half of the steps between pitched frames glide (0.05 to 2 semitones), at least 12% of its frames are 15 dB under its loud level, and it lasts 1.5 s, from its first 40 ms window's start to its last's end. Measured on two Kokoro voices and a recorded one (whisper.cpp's `jfk.wav`), each also at 1.5×, band-limited to 300–3000 Hz, under a −40 dB noise floor and with echo, against pads, arpeggios, a legato lead, sparse and staccato notes, drums, a voice over pads and drums, and one-shot effects: gliding share 0.56–0.76 for speech, ≤ 0.02 for notes, 0.39 for drums (a kick's falling pitch); quiet share 0.16 (echo) to 0.59 for speech, 0 under a song. The cuts sit between drums and the lowest voice, and under the echoed voice. The length: in one-second cuts of the same material 1–2 of 10 drum cuts passed as speech, at 1.5 s none did while every cut of the synthetic voices still passed; a line under 1.5 s is not judged.
- **`voice_buried`**: while a voice speaks (its momentary loudness within 10 dB of its loud level, the block itself not silent), its lead over the sum of the tracks that are not voices is under 6 dB, over at least 0.5 s of such blocks; stretches less than 2 s apart are one finding. At the voice's JSX line; the message names the main other tracks, and the fix multiplies the volume of every other track sounding in those blocks' 400 ms windows by one factor, which scales their sum by it: enough to put the median lead at 10 dB and to lift all but four buried blocks over 6 dB, rounded down to two digits. Six, not ten: practice keeps beds 10–20 dB under narration and the skill asks 10, but a bed a few dB hotter is a choice, while one at or near the voice's level (both left at volume 1, the usual mistake) is not.
- **`mix_overload`**: the sum's peak exceeds the limiter's ceiling by more than 3 dB; a lookahead limiter's cut of 1–3 dB on peaks passes unheard, deeper cuts flatten transients and pump. At the track with the highest peak; the fix multiplies the volume of every track sounding there by one factor, ceiling / peak rounded down, which brings the sum's peak under the ceiling.

**Cost:** measured on a 60 s mix of music, a 50 s voice and ten effects, on a loaded 16-core machine: about 1.2–1.5 s, of which decoding is most (0.47 s for the 60 s MP3), K-weighting a 60 s stereo track 64 ms and voice detection 117 ms for 20 s. `reel check` runs it beside the sweep, so it adds no wall time to a check of a few seconds or more. `reel audio` without a file took 2.7–3.6 s on the fixtures, most of it mounting the video.

**Rejected:**
- Encoding the mix and measuring the file: slower, and the limiter would hide the overload it should report.
- FFmpeg's `ebur128` meter per track: it gives no per-block values to compare a voice with the rest at the same moment.
- A `data-voice` attribute: markup the agent must remember, when the sound tells speech from music reliably on the material above. A sung voice over sparse accompaniment may count as a voice; then a bed burying the singer is reported, which is still a fair note.
- A finding for silence: a pause can be meant. Silences are reported, not judged.
- Whisper for voice detection: an optional tool and a model, and seconds per file.

## Rendering

The renderer splits the frame range across parallel workers. Each worker loads the page in its own headless Chromium; the page mounts the video once, and for each of its frames the worker calls `seek(frame)`, waits until the page has settled, and screenshots it into its own FFmpeg segment. The segments are concatenated, and audio, mixed separately from `<audio>` and `<video>` tags (slice R5), is muxed in at the end. Every command that captures frames (`check`, `frames`, `diff`, `render`) uses the same worker pool.

Measurements marked slice 1 or slice 6 were taken on the first version. The path from a seeked page to FFmpeg is unchanged, so they stand; slice R1's measurements of the React page are in Implementation: Vite serves the project to the page.

### Speed is a requirement

**Chosen:** every frame-capturing command parallelises across a pool of browser workers from v1. Slow paths are bugs.

**Why:**
- User requirement: no slow software.

### Render in parallel chunks, then concatenate

**Chosen:**
- `src/browser/pool.ts` runs N workers, each a separate Chromium process with one page (default N = half the logical CPUs, at least 1; `--workers <n>` overrides; never more than the frames to capture when that is known before boot, as with `--range` or `--at`; `render` counts a range with one end counted from the end, `--range 90--1`, as one frame until the video is planned, then grows the pool to its segments).
- `render` splits `[0, frames)` into N contiguous chunks. Each worker encodes its chunk into its own segment with identical encoder settings; FFmpeg's concat demuxer joins the segments with stream copy, then the mixed audio is muxed in.
- `check`, `frames` and `diff` distribute their frames across the same pool.
- Video frame extraction (see Media) runs in parallel per file before capture starts.

**Rejected:**
- A single page: simplest, but roughly 1–3 minutes for a one-minute 30 fps video.
- Several pages in one browser process: they share one renderer and GPU process and scale worse than separate processes.

**Why:**
- Chunks are independent because every frame is a pure function of *t*; the determinism check guarantees it.

**Constraint:** each chunk must start on a keyframe so stream-copy concat is exact; a fresh encoder per chunk does this by default. The concat list gives each segment an explicit `duration`; otherwise the demuxer derives it from the packets, which x264's B-frame delay shortens, and frames after a boundary land early (measured in slice 1: 10 ticks of 1/15360 s at 8 workers). Each duration is the difference of the segment's end and start times, each rounded to whole microseconds, so rounding cannot accumulate over many segments.

**Frame selection:** frames are whole numbers; the video has frames `[0, frames)`. `--range a-b` renders frames *a* to *b* inclusive, negative ones counted back from the last frame (see CLI), and fails (exit 2) when either lies outside the frames. `--scene <name>` renders only the frames on which that clip shows: its window cut by its ancestors' and the video's; with it, `--range` is the clip's: a non-negative end counts from its first frame, a negative one back from its last. No float arithmetic decides a frame, so the first version's rules for rounding seconds to frames are gone.

### Where a full render's time goes

An agent that made a 1–2 minute narrated product video with screen recordings reported that a full render took about 10 minutes, so it rendered twice and reviewed the rest as stills, which hide motion and the voice's timing. The benchmark `test/bench/` stands in for that video: 1920×1080, 30 fps, 2610 frames (87 s) in six clips joined by fades, two full-frame screen recordings (`test/evals/footage.ts`) with `data-speed="fit"` and a `zoom`, title cards with a slow push-in, a lower third, six gradient cards, and a voice line in every clip. `node test/bench/setup.ts` makes the project.

Measured on a 16-core machine (no SMT) at the default 8 workers. Other worktrees ran test suites throughout (1-minute load 15–125), so wall times are noisy; CPU times and shares are steadier.

- **The whole render:** 97 s at load 15, 27 frames/s; 446 s of CPU (171 ms a frame), 459% CPU. Boot 0.6–3 s. Extraction with a warm cache 0.02 s. Mix planning runs during capture; the concat and AAC mux after it take 0.3–2 s.
- **Workers:** of each worker's time, capture took 90%, waiting for its FFmpeg 3.4%, FFmpeg's flush after the last frame 2.7%. The chunks finished within 2.3 s of each other in a 23 s render of 900 frames. The pipeline barely stalls; the work is the capture.
- **Capture, one worker:** seek and settle 15–23 ms a frame, the 2× screenshot 110–250 ms (1× about 40, the draft's 0.5× 22–35). Footage costs nothing extra: with a 3840×2160 recording the seek took 4.6 ms against 3.8 ms at 1080p, the screenshot the same. Per 2× screenshot of gradient cards, about 170 ms of CPU: the GPU process (Chromium's software compositor) 95 ms, the browser process (readback and JPEG) 50 ms, the renderer 26 ms. `--disable-gpu`, `--disable-gpu-compositing`, `--enable-gpu-rasterization`, `--disable-oop-rasterization` and other ANGLE backends changed it by less than the noise; the headless shell composites in software whatever the flags (SwiftShader serves only WebGL).
- **FFmpeg, per frame from the captured JPEGs:** decode 7 ms, the scale and colour step 24 ms, x264 `medium` 50–70 ms with its default threads.

Changes, each against the version before on the same captured frames or renders:

| Change | Measured | Output |
|---|---|---|
| Planar RGB (`gbrp`) in the scale step instead of packed `rgb24` | the step's CPU fell by a quarter (decode and step 4.67 s → 3.73 s for 150 frames) | byte-identical frames |
| x264 one thread per 1920×1080 of output | FFmpeg CPU per frame −21% to −37% (150 frames: titles 12.8 → 8.0 s, gradients 16.2 → 12.8 s, footage 9.5 → 6.5 s) | size within 0.3%, PSNR against a lossless encode within 0.05 dB |
| Both, end to end, 900 frames, three interleaved pairs | CPU 140–152 s → 122–128 s (−15%) | |
| Both, full benchmark, three interleaved pairs | CPU 391–395 s → 350–355 s (−10%); wall 61.5–62.2 s → 60.2–60.6 s (−2.5%) | MP4 8.68 → 8.66 MB; the two renders differ by 56.9 dB PSNR |

At 4K output one x264 thread took 320 ms a frame, slower than the capture, so the count grows with the output's pixels.

The draft needs 8.4 times less CPU than the full render (43–45 s against 363–374 s, two interleaved runs) and finished 5.4 times sooner (12.8 s against 68.7 s); a draft of the 25 s `demo-ask` scene took 4.6 s. The skill and the `AGENTS.md` block first told the agent to review motion and sound with `reel render --scene <name> --draft`. They no longer do: an agent cannot watch an MP4. In a 20 s, three-scene session (GPT-6.2 Sol, scaffold text only) the agent rendered four drafts, 8.5 s or 21% of its tool time, and reviewed motion with `reel inspect --range` and `reel frames --at` instead. The skill now sends motion to `reel inspect --range` and sound to `reel audio`, and names the draft as something to offer a user who wants to watch.

**Rejected:**
- Chromium's downscale (CDP `clip.scale: 0.5` at device scale 2): its output was the size and bytes of a 1× capture, so it rasters at 1× again and loses the supersampling.
- The new headless mode (`channel: "chromium"`): a second browser download for every user, not measured.
- More segments than workers, taken from a queue, to even out chunks: they finished within 2.3 s of each other, and each segment adds a keyframe and a flush.

**Later:**
- More workers than half the CPUs. Wall time follows each worker's serial capture, not the CPU spent, so the CPU saved above shortened the render by little. Whether more workers fill idle cores could not be measured: the machine was never quiet. Under that contention (load 15–52), one interleaved pass each took 61.7 and 125 s at 8 workers, 68.7 and 69.6 s at 12, 82.1 and 70.6 s at 16, all at 470–580% CPU. The CLI's own Node process is no ceiling: 9.8 s of CPU in a 25 s render. Each worker also holds a 2× page, which caps the count on a small machine. Measure on a quiet machine before changing the default.
- A real GPU for raster and compositing: the software compositor is the largest cost, but GPU raster differs by driver and is absent in CI.

### Incremental renders: later

**Not built:** reusing the encoded segments of clips that did not change since the last render, as the agent asked.

The design considered:
- **Spans.** Segments already join by stream copy, exact because each starts on a keyframe (see Render in parallel chunks). A cut between two clips could end one cached segment and start the next. A transition's frames show both clips, so a span runs from the end of one transition to the start of the next, and an edit to either clip re-renders the transition.
- **Key per span:** the encoding (quality, scale, capture, output fps, CRF, preset, size), the versions of reel, Chromium and FFmpeg, and what the span's frames show. The last is the hard part. From the source, as `reel diff` finds which clips an edit touches: props computed in the parent, a constant shared between scenes, the cascade of a stylesheet, `useReel()`, a sibling's length that shifts the clip, or a changed image, font or footage file each reach a clip without an import, and a key that misses one puts stale frames into the final file with no finding to show it. From the page, a fingerprint of each frame (its DOM, adopted stylesheets, the seeked animation times, the hashes of the files it loads): exact only for what the DOM holds, not canvas or WebGL pixels, scroll offsets, form values or shadow roots, and it needs a seek per frame, 15–23 ms against 110–250 ms for the capture.
- **Audio:** the mix is planned during capture and muxed in under 2 s, so it would be mixed afresh each time.

**Gain on the benchmark:** an edit to one of six scenes would re-render about a sixth of the frames plus a seek per frame for the fingerprint, about a quarter of the full render's time. `reel render --scene <name>` already renders one clip with its sound at the same cost per frame, and a draft of it in a fifteenth of the full render's time (4.6 s against 68.7 s); that is what a user who wants to watch an edit needs, and the full file is rendered once at the end.

**Revisit when:** users render the full video repeatedly after small edits, where `--scene` and `--draft` do not serve.

### Encoder defaults, plus a draft mode

**Chosen:**
- Default: H.264, `yuv420p`, CRF 18, preset `medium`, `+faststart`, at the project fps. `--crf` and `--preset` override. Output dimensions are rounded down to even numbers, as `yuv420p` requires, with a minimum of 2×2 (a 1-pixel side is padded).
- x264 runs with one thread per 1920×1080 of output (`encoderThreads` in `src/render/encode.ts`), not its default of 1.5 per core: every worker runs its own encoder, and their threads only contended. See Where a full render's time goes.
- `--draft`: half resolution, preset `ultrafast`, CRF 28. Half resolution is captured directly (see the constraint below), so capture time also drops, not just disk.
- A full render is captured at twice the resolution and scaled down once to the video's size; see Supersample below. `--json` reports the mode as `quality`: `"draft"` or `"full"`.
- `--scale <n>` (a number, at least 1, default 1): the MP4 is *n* times the video's width and height, with the same layout; see Output scale below. `--capture <n>` (at least `--scale`, default the larger of 2 and `--scale`): captured pixels per CSS pixel; see Capture factor below. Neither can be combined with `--draft` (exit 2).

**Rejected:** only one quality level: wastes render time and disk on intermediate renders.

**Why:**
- The defaults play everywhere and look clean; draft serves the user's speed requirement.

**Constraint:** a draft must show the same layout as the full render, so the CSS viewport stays at the project size; a smaller viewport changes `vw`/`vh` units and width media queries. Measured in slice 1 on one worker at 1920×1080, with CSS layout unchanged unless noted:

| Method | Capture | Output |
|---|---|---|
| Full size | 64 ms | 1920×1080 |
| Playwright `deviceScaleFactor: 0.5`, CDP capture | 64–67 ms | 1920×1080: still rasters at full size |
| CDP `Emulation.setDeviceMetricsOverride` with `deviceScaleFactor: 0.5` | 50 ms | 960×540 |
| CDP capture `clip.scale: 0.5` | 50 ms | 960×540 |
| Chromium flag `--force-device-scale-factor=0.5` | 36–40 ms | 960×540 |
| Half-size viewport with a scaled stage | 36–48 ms | 960×540, but layout changes |

Draft launches Chromium with `--force-device-scale-factor=0.5`: it keeps the layout and is the fastest. Except at an odd side: there the flag rounds the viewport up (181 CSS px became 182 in slice R1), which changes layout; a worker that finds its viewport changed relaunches at scale 1 and captures with `clip.scale: 0.5` instead. On the scaffold it renders 150 fps at 8 workers against 86 fps at full size.

### Supersample: capture at 2×, scale down once

**Chosen:** every full `reel render` launches Chromium with `--force-device-scale-factor=2`, so the page keeps the video's `width`×`height` CSS viewport and rasters at 2W×2H. Each worker's FFmpeg scales the capture to W×H with `scale=W:H:flags=bilinear` (plus the exact-rounding flags of the JPEG conversion; see Capture JPEG through CDP below) ahead of the existing pad and crop; it is the only resampling of the capture. An odd side behaves as at 1×: the capture is 2W×2H, scaled to W×H, then the odd row or column is cropped. Images and `<video>` footage are drawn by Chromium at the doubled density from the same source pixels (extracted footage frames keep the source's size), then take part in the one downscale. The default, not an opt-in flag: 1× was the default first, and a user found slow text motion at 1× too jumpy and 2× good (a slow push-in on a title card). `frames`, `inspect`, `check`, `preview` and `diff` stay at 1×: they look at layout and content, which supersampling barely changes, and `reel diff` compares its own 1× captures of both trees, never MP4s. A viewport that differs at device scale 2 fails the render with both sizes; only a draft falls back to scaling the capture (see Encoder defaults).

The raster scale is not visible to the page: `devicePixelRatio` stays 1 and the viewport is the same, so text, transforms and fractional positions lay out as at 1×. Two things differ. Chromium snaps border widths to device pixels, so a sub-pixel border lays out differently: a box with `1.5px` borders measured 12 CSS px wide at 1× and 13 at 2×, moving its sibling by 1 px (found in review). And a `<canvas>` sized by `devicePixelRatio` keeps its 1× backing store, so it is upscaled and gains no detail.

**Why:** text that moves or scales slowly jiggled. Chromium places a glyph run on whole device pixels, so between frames words jumped instead of gliding, and a gap between words could change by a pixel. Twice the device pixels halve the step. Measured on `test/fixtures/moving-text` (1920×1080, Inter, 30 fps): `diagonal` glides a 76 px heading 106 px right and 290 px up over 67 frames with `ease.inOut`; `zoom` moves an 88 px heading 240 px up while it scales 1 → 0.72; `push-in` scales a whole scene with an 88 px heading 1 → 1.04 over 105 frames, about its centre. Each MP4 from `reel render --scene` was decoded to grey; per frame, ink summed per column, the five words split at the four widest blank runs. *Gap* is from one word's right edge to the next word's left edge, an edge being where the column profile crosses 25% of the word's peak, interpolated; with scaling, divided by the scale. *Pitch* is the distance between adjacent words' ink centroids. *Position* is a word's centroid minus where the intended motion puts it. Each cell is the largest frame-to-frame change, in output pixels:

| Scene | Metric | 1×, hinted | 2×, hinted | 1× | 2× |
|---|---|---|---|---|---|
| diagonal | gap | 0.13 | 0.42 | 0.53 | 0.36 |
| diagonal | pitch | 0.39 | 0.14 | 0.35 | 0.27 |
| diagonal | position | 0.81 | 0.45 | 0.26 | 0.21 |
| zoom | gap | 2.01 | 1.09 | 0.67 | 0.38 |
| zoom | pitch | 1.43 | 0.61 | 0.44 | 0.34 |
| zoom | position | 1.01 | 0.60 | 0.46 | 0.24 |
| push-in | gap | 1.13 | 1.10 | 0.50 | 0.28 |
| push-in | pitch | 0.88 | 0.46 | 0.45 | 0.27 |
| push-in | position | 0.75 | 0.36 | 0.34 | 0.21 |

"Hinted" is Chromium's default font hinting, which reel turns off (see Seek by rendering below); the last two columns are what reel renders. The hinted 2× column was scaled down with `bicubic`, the others with `bilinear`. At 1× with hinting the diagonal moves the whole line by whole pixels, so its gap hardly changes while its position steps by a pixel. The filter was chosen on unhinted captures: summing gap, pitch and position over the three scenes, `bilinear` scored 2.55 px, `bicubic` 2.87, `lanczos` 2.92 and `area` 3.63. With hinting, `bicubic` had led on pitch and position.

Cost, best of 3 at the default 8 workers on a 16-core machine shared with other work (load about 14), wall time including boot:

| Project | Frames | 1× | 2× |
|---|---|---|---|
| scaffold (with its push-in) | 162 | 2.5 s, 66 fps | 4.9 s, 33 fps |
| moving-text `diagonal` | 67 | 1.4 s, 48 fps | 2.2 s, 30 fps |
| moving-text `zoom` | 67 | 1.4 s, 48 fps | 2.2 s, 30 fps |
| moving-text `push-in` | 105 | 1.8 s, 59 fps | 3.1 s, 34 fps |

The largest process grew from about 535 MB to 815 MB on the scaffold.

**Rejected:**
- Only turning hinting off: it is free and gets most of the gain, so reel does it for every render; 2× on top still roughly halves the remaining change on the zoom and the push-in.
- Downsampling in Chromium (CDP `clip.scale: 0.5` at device scale 2): not measured; FFmpeg's scaler already runs on every frame for the colour conversion and lets the filter be chosen by measurement.
- A larger default factor: 2× already halves throughput, and more buys less (see Capture factor).
- 1× by default with `--supersample` to opt in (the first version): the 1× render is what users saw, and it jiggled.
- `will-change: transform` on the scaled element, so Chromium moves one raster instead of re-placing glyphs, and `text-rendering: geometricPrecision`: on the `push-in` scene (lossless, 1×), word centroids off a straight-line fit kept their largest frame-to-frame jump at 0.30 and 0.31 px against 0.31 without; neither helped.

### Output scale: a larger raster of the same layout

**Chosen:** `reel render --scale <n>` writes an MP4 of *n*·W×*n*·H, rounded, with the CSS viewport still W×H, so the layout, every `px` and every finding are those of the video. Chromium rasters at device scale max(2, *n*); when that is above *n* (any *n* below 2), FFmpeg scales down to *n*·W×*n*·H as in Supersample. At *n* = 2 the capture is the output: no downscale. Images and footage gain detail up to their source's size; a `<canvas>` sized by `devicePixelRatio` does not (see Supersample).

**Why:** a 4K file from a 1080p project without rewriting its layout. Measured on `moving-text` `push-in` (105 frames, lossless; word centroids off a straight-line fit, in 1080p pixels, so 4K values are halved), and wall time at the default CRF, best of 2, 8 workers, load about 18:

| Output | Capture | RMS | Largest jump | Wall time |
|---|---|---|---|---|
| 1920×1080 | 1× | 0.079 | 0.31 | 2.1 s |
| 1920×1080 | 2× | 0.047 | 0.20 | 3.3 s |
| 3840×2160 | 2× | 0.040 | 0.17 | 4.2 s |
| 3840×2160 | 4×, scaled down | 0.023 | 0.13 | 9.2 s |

**Rejected:**
- Supersampling 4K (capture at 2*n*): 2.2 times the time of the 2× capture for 0.04 px less jump; 4K at 2× already moves text as smoothly as the 1080p default.
- A `--width`/`--height` pair: a size of another aspect would need a policy for the difference; a factor keeps the aspect.

### Capture factor: denser capture on request

**Chosen:** `reel render --capture <n>` rasters at device scale *n* and scales down once to the output, with `bilinear` as at 2×. *n* is at least `--scale` (exit 2 otherwise): a smaller capture would be enlarged, adding blur and no detail. So `--capture 4` makes a 1080p file from a 4K capture, and `--scale 2 --capture 4` a 4K file from an 8K one.

**Why:** a user wanted the smoothest final export of slow motion and accepted the time. Measured on `moving-text` `push-in` as in Output scale (load about 14):

| Output | Capture | RMS | Largest jump | Wall time |
|---|---|---|---|---|
| 1920×1080 | 2× | 0.047 | 0.20 | 3.3 s |
| 1920×1080 | 3× | 0.041 | 0.16 | 5.4 s |
| 1920×1080 | 4× | 0.037 | 0.14 | 8.2 s |

Largest jump per downscale filter, lower is better:

| Output, capture | `bilinear` | `bicubic` | `area` | `lanczos` |
|---|---|---|---|---|
| 1080p, 2× | 0.20 | 0.18 | 0.28 | 0.20 |
| 1080p, 3× | 0.16 | 0.19 | 0.21 | 0.21 |
| 1080p, 4× | 0.14 | 0.15 | 0.19 | 0.14 |
| 4K, 4× | 0.13 | 0.16 | 0.15 | 0.14 |

`bilinear` has the lowest RMS in every row, so one filter serves every factor.

**Rejected:**
- A higher default: 4× takes 2.5 times as long as 2× for 0.06 px less jump.
- A filter per factor: no factor where another filter led on both RMS and jump.

### Output frame rate: sample the timeline, not rewrite it

**Chosen:** `reel render --fps <n>` sets the MP4's frame rate; default the video's fps. Any whole rate from 1 to 240 works, above or below the video's and not only a multiple: MP4 frame *i* shows the video at frame `first + i × fps / n`, computed as one division of whole products, so a sample on a whole frame is exactly that frame. 240 is above any display's rate; FFmpeg stops keeping very high rates it is given (asked for 2³¹ fps, it wrote 1001000). A span of *F* video frames gives `⌈F × n / fps⌉` MP4 frames; at a multiple of the fps the MP4 lasts exactly as long, otherwise up to one MP4 frame longer. `--json` reports `fps` and `frames` of the MP4.
- The page seeks fractional frames. `useFrame()` returns them, so `progress`, `lerp`, eases, `appear`, transitions and CSS animations (whose time is the local frame divided by the fps) move smoothly between whole frames with no change to the author's code. Clip windows hold for fractional frames as for whole ones: a clip with `frames={30}` from 0 shows up to 29.5, and its children see 29.5 there; hidden, they keep the nearest whole frame.
- Code that needs a whole frame (an index, `frame === 30`, a seed meant to change once per frame) must take `Math.floor(frame)`; the skill's animation topic says so. No check: a lint rule for `items[frame]` or `frame ===` would fire on code that is right at the authoring rate, and the determinism check cannot see it, since both captures of a frame agree.
- Footage picks its source frame by time, so a 60 fps recording in a 30 fps video rendered at 60 shows every one of its frames. Capture spans carry the render's sample grid (`Samples` in `src/runtime/frames.ts`: origin, fps and rate, with integer sample indices). Capture, extraction planning (each clip's first and last sample inside its window) and the page's prefetch of the next sample's frame all compute a sample from its index the same way, so they agree on every boundary; summing steps instead put a sample at 14.999999999999998 where the render seeks 15, and extraction missed the source frame shown there (found in review, at 30 → 44 fps).
- Sound is unaffected: the mix covers the video's frames in seconds, whatever rate the pictures are sampled at.
- Workers split the MP4's frames, not the video's, into contiguous chunks; each segment and the concat run at the output rate.
- Everything else speaks in whole authoring frames: `check` (and its determinism re-capture), `frames` and its sheet labels, `inspect`, `diff`, `--at`, `--range` and `--scene`, and finding spans. A render failing at a fractional sample reports the whole frame it falls in.
- `reel preview` offers the same choice: a rate menu (Video rate, 30 fps, 60 fps) samples real-time and frame-exact playback on the same grid as a render, with the same arithmetic, up to the last sample before the video's end, and passes the rate to its draft render as an `fps` query parameter. Video rate follows the fps through hot updates; a chosen 30 or 60 stays chosen. Paused, the viewer shows a whole frame, and copied references and its findings name whole frames.

**Rejected:**
- Changing `<Reel fps>`: every length is in frames, so 30 → 60 halves every duration and forces a rewrite.
- A `<Reel>` prop for the output rate as a durable default: one more place to look when the render's rate is unexpected. Add it if users ask for the rate to travel with the project.
- Interpolating frames in FFmpeg (`minterpolate`): guesses motion and smears text, where sampling the timeline renders it exactly.

**Why:** the user wants to compare 30 and 60 fps smoothness without rewriting the video. Measured on a 16-core machine at the default 8 workers, best of 3 at load 6 to 13:
- `test/fixtures/moving-text`, clip `sweep` (a heading eased 600 px across in a second): the heading's left edge moves at most 56 px between MP4 frames at 30 fps and 29 px at 60.
- The scaffold, 162 frames at 30 fps: 2.4 s (66 frames/s) at its own rate; with `--fps 60`, 324 frames in 3.9 s (82 frames/s); with `--fps 60` and the 2× capture, then opt-in, 8.5 s (38 frames/s). Boot and concat are paid once, so twice the frames cost 1.6 times the wall time.
- Renders of the scaffold with a lossless encode (`--crf 0`) at 30 and 60 fps: every even frame of the 60 fps render is byte-identical to the 30 fps render's frame (`test/render.test.ts`). The audio-mix fixture at 20 and 40 fps: identical AAC packets and duration (`test/media.test.ts`).

### Seek by rendering, fix the clock, pause animations

**Chosen:**
- `seek(frame)` (`src/runtime/seek.ts`) sets the frame in `<Reel>`'s store inside `flushSync`, so React renders and commits the frame before it returns, layout and passive effects included: React flushes the passive effects of a synchronous render before `flushSync` returns. Checked in slice R1: a chart drawn on a canvas in `useEffect` is captured right on every frame and byte-identical at 1 and 4 workers.
- It then waits until the video's Suspense boundary shows no fallback. The fallback is a component of `reel`'s that counts itself while mounted; `seek` resolves when the count is 0. Checked in slice R1 with data fetched through `use()` at boot and a `lazy()` component first rendered on frame 5.
- Last, it pauses every CSS and Web Animation in the video and sets its `currentTime` to the local frame of the clip enclosing its target, divided by the fps. Animations also start paused (`animation-play-state: paused !important` on every element, in the page's stylesheet), so none plays on the page's clock before its first seek; the first version measured an animation that had played being drawn about 12 ms off. It keeps every animation it has seen until the animation is cancelled or its element leaves the tree, because `getAnimations()` drops a finished animation without fill once its time passes its end, and seeking back must find it again.
- Before each capture, `settle()` waits for `document.fonts.ready` and for the images the frame shows, `<img>` and CSS images alike, and returns media findings (see Media: Images).
- Each worker opens the page at 1920×1080, the common size, and reloads it at the video's size when that differs, so the first render already sees the viewport it is captured at (a component that reads `window.innerWidth` drew for the wrong size otherwise). The reload costs one warm page load on such workers. A video whose size itself depends on the window's is a `runtime_error`.
- The page's clock is fixed with Playwright's `page.clock.setFixedTime(0)` before load: `Date` stands at 0, so a video that reads it draws the same on every worker; timers and `requestAnimationFrame` keep running.
- Each seek and capture has 30 s; a seek that does not settle closes that worker and becomes a `runtime_error` at its frame. A render error during a seek is a `runtime_error` at that frame (React unmounts the tree after it, so the command stops). When one worker fails, the pool aborts the others through an `AbortSignal`: an in-flight capture closes its browser at once, its FFmpeg is killed and reaped, and the command reports the first failure. No animation-frame wait: CDP `Page.captureScreenshot` already produces a fresh frame that includes the seek. Capture stays behind a renderer interface (`Renderer` in `session.ts`) so the method can change.

Two Chromium settings removed the seek-path differences found in slice 1, where `--workers 1` and `--workers 4` differed by a few anti-aliased pixels: `--disable-partial-raster` (a tile is rastered whole rather than only its invalidated part; no measured cost) and `--disable-lcd-text`. They fix those raster differences; they do not guarantee that every frame is independent of its seek path, which the determinism check (R4) verifies. A third setting changes how all text is rasterised, in every command: `--font-render-hinting=none`. Hinting snaps glyph outlines to the pixel grid, so text that moves or scales slowly jumps between grid positions; unhinted glyphs follow their exact positions, at a slightly softer edge (measured in Supersample above: on a slow zoom the largest frame-to-frame change of a word gap fell from 2.01 to 0.67 px). The scaffold renders at 63 fps hinted and 64 fps unhinted, and `reel check` takes 2.24 s and 2.22 s (best of 5, interleaved). The flag affects Chromium on Linux, where reel's measurements were taken; the live page of `reel preview` runs in the user's browser and keeps its hinting. A difference no Chromium setting removed (R7): a capture that follows seeks without a capture can keep anti-aliased edges of the last captured frame; the determinism check confirms a difference after two animation frames (see Checks: How the determinism check visits frames).

**Rejected:**
- Playwright's clock installed and paused, as the first version did: React schedules the reveal of suspended content on a `setTimeout` (throttled to 300 ms after the fallback appeared), which a paused clock never fires. Measured in slice R1: a video that suspends at boot never finished mounting (the 30 s boot timeout); with the fixed clock it renders in 1.2 s. Timers and `requestAnimationFrame` in a video are lint errors (`timer_or_raf`), and the determinism check sees their effect.
- Chrome's `HeadlessExperimental.beginFrame` on a pinned chrome-headless-shell, as HyperFrames does. It guarantees the screenshot matches the seek and is faster, but it is Chromium-only, needs a pinned browser build and was a large source of complexity in HyperFrames.

**Why:**
- A frame is a pure function of the frame number, rendered synchronously: nothing is left to wait for except data the video asked for, which Suspense announces.

**Revisit when:** frames mismatch their seek in practice, or render speed matters more than simplicity.

### Capture JPEG through CDP for video and sheets, PNG for checks

**Chosen:** each frame is `Page.captureScreenshot` over a CDP session, in one of two formats (`ImageFormat` in `src/browser/session.ts`):
- JPEG, quality 90, where the frame is only re-encoded or looked at: `reel render` (full and draft) and the tiles of `reel frames` sheets; and `reel check`'s fingerprint of a frame, which it only compares (see Checks: How the determinism check visits frames). Each render worker writes its frames to the stdin of its own `ffmpeg -f image2pipe -c:v mjpeg`, which encodes the chunk's segment.
- PNG with `optimizeForSpeed`, where pixels are compared or measured: `reel check`'s measurements (frame 0, the text region and its two diagnostic captures, both views of a sample whose fingerprints differ), `reel diff`, a single frame `reel frames --at` writes as `frame-<n>.png`, and crops (`--crop`), whose small text JPEG would blur at its edges. The contact sheet itself stays a PNG screenshot of the sheet page.

FFmpeg converts the JPEG's full-range BT.601 YCbCr to RGB in the one scale step (the downscale of Supersample when the capture is larger than the output, or a conversion at the capture size otherwise, as in a draft or `--scale 2`) with `accurate_rnd+full_chroma_int`, then to BT.709 limited range as before. The RGB is planar (`gbrp`): packed `rgb24` gave byte-identical frames at a quarter more CPU in that step. Its default conversion read greys about a level dark (the green of `#0d1117` came out 15 instead of 17), and YCbCr to YCbCr keeps the BT.601 matrix under the BT.709 tag; together, luma averaged 1.6 levels dark on gradients. With the flags, an output frame differs from the PNG path's by 0.0 levels on average and 0.5 RMS before x264. `test/render.test.ts` renders flat patches at CRF 0 and requires each within a level of its BT.709 value and luma without a lean.

**Why:** the 2× capture made PNG the bottleneck. A 3840×2160 PNG of gradients or footage is 7–8 MB that Chromium compresses, sends base64 over CDP, and FFmpeg inflates again (165–200 ms of CPU per frame for FFmpeg's decode alone; JPEG 9–14 ms). Flat text compresses well, so there the formats cost about the same.

Measured on a 16-core machine with no other work (1-minute load under 2 before each batch), on a 1920×1080, 30 fps project of three 90-frame clips: text (a heading and twelve paragraphs on a dark ground, slow push-in), gradients (an animated linear gradient, four blurred radial highlights, a heading with a shadow), footage (a 1080p `<video>` of a fractal with temporal grain, a caption). Per capture, one worker, median of 15 interleaved captures per scene (the CDP call only, after the seek), and the median image size:

| Scene, capture | PNG | JPEG q80 | JPEG q90 | JPEG q95 |
|---|---|---|---|---|
| text, 2× | 97 ms, 0.41 MB | 105 ms, 0.26 MB | 113 ms, 0.32 MB | 111 ms, 0.38 MB |
| gradients, 2× | 285 ms, 7.71 MB | 97 ms, 0.11 MB | 115 ms, 0.20 MB | 109 ms, 0.41 MB |
| footage, 2× | 251 ms, 7.23 MB | 109 ms, 0.48 MB | 115 ms, 0.74 MB | 114 ms, 1.15 MB |
| text, 1× | 41 ms | 40 ms | 43 ms | 43 ms |
| gradients, 1× | 96 ms | 38 ms | 36 ms | 44 ms |
| footage, 1× | 102 ms | 40 ms | 43 ms | 46 ms |
| text, 0.5× (draft) | 33 ms | 30 ms | 30 ms | 29 ms |
| gradients, 0.5× | 45 ms | 18 ms | 30 ms | 32 ms |
| footage, 0.5× | 34 ms | 14 ms | 18 ms | 18 ms |

End to end, the default 8 workers, 5 interleaved runs, median and range of wall time, and median CPU time of the CLI and its children:

| Command | PNG wall | JPEG wall | PNG CPU | JPEG CPU |
|---|---|---|---|---|
| `reel render` (2× capture) | 17.7 s (17.6–18.3) | 11.4 s (11.1–12.4) | 120 s | 60 s |
| `reel render --draft` | 2.88 s (2.81–2.90) | 2.34 s (2.33–2.41) | 13.4 s | 8.4 s |
| `reel frames` (overview: 9 frames, 3 sheets) | 1.68 s (1.65–1.71) | 1.34 s (1.33–1.38) | 3.7 s | 3.3 s |
| `reel frames --cuts` (19 frames, 4 sheets) | 1.78 s (1.72–1.88) | 1.47 s (1.45–1.50) | 4.0 s | 3.6 s |

The ranges do not overlap on any path. A JPEG quality of 95 cost 5% more CPU than 90 on the full render (63.8 s against 60.9 s, one idle pair; 7% under load) for 0.24 dB on gradients.

Quality after the final H.264 encode at the default CRF, PSNR and SSIM of the whole frame against the same render from PNG at CRF 0 (lossless); for drafts, against a lossless PNG draft:

| Render | Format | text | gradients | footage |
|---|---|---|---|---|
| full | PNG | 49.67 dB, 0.99946 | 54.38 dB, 0.99704 | 45.89 dB, 0.98935 |
| full | JPEG q80 | 49.68 dB, 0.99944 | 52.03 dB, 0.99588 | 45.63 dB, 0.98889 |
| full | JPEG q90 | 49.71 dB, 0.99946 | 52.76 dB, 0.99610 | 45.76 dB, 0.98905 |
| full | JPEG q95 | 49.71 dB, 0.99947 | 53.00 dB, 0.99627 | 45.80 dB, 0.98908 |
| draft | PNG | 46.02 dB, 0.99837 | 48.86 dB, 0.99237 | 40.33 dB, 0.97591 |
| draft | JPEG q90 | 44.54 dB, 0.99692 | 48.09 dB, 0.99187 | 38.69 dB, 0.97268 |

On text the full render is unchanged; the largest loss, 1.6 dB on gradients, leaves them at 52.8 dB, about half a level RMS. The 2× capture's downscale averages JPEG's blocks away, which is why the full render loses less than the draft. The MP4 grows by 6% (6.54 MB against 6.14 MB) since x264 spends bits on what JPEG added.

**Rejected:**
- PNG for renders (slice 1 to here): in slice 1, at 1× on the scaffold, JPEG was no faster once 8 workers filled the CPU, so the lossless format won. The 2× capture and content that compresses badly changed that.
- JPEG for checks: contrast and `reel diff` decode pixels and compare them against thresholds, and determinism compares hashes (layout reads boxes from the probe, not pixels); JPEG's ringing would move all of them and no measurement shows it would not. PNG stays.
- PNG sheet tiles: JPEG tiles made `reel frames` 17–20% faster end to end, with every run faster than every PNG run.
- A JPEG sheet file (`sheet-<i>.jpg`): it would change the file names agents and the skill use, for a sheet that is captured once per run.
- WebP: about 500 ms per frame (slice 1).
- Playwright's `page.screenshot`: about 15% slower per frame than CDP directly.
- Raw pixels: CDP's capture APIs (`Page.captureScreenshot`, `Page.startScreencast`, `HeadlessExperimental.beginFrame`) return encoded images only.

### Only the project and the runtime are reachable

**Chosen:** the local server (`src/browser/server.ts`) answers the page itself and hands every other request to Vite's middleware (see Implementation: Vite serves the project to the page), which serves only files inside the project and the `reel` package (`server.fs.allow`, `strict`). Vite's check does not cover `public/`, whose middleware follows a symlink anywhere, so the server first resolves the files a request could name (under `public/`, under the root, or an `/@fs/` path) and answers 403 when one lies outside both after symlinks. Not covered: a file Vite reads while transforming another, such as a stylesheet `@import`ed through a symlink that leaves the project; it is inlined into the importing module without a request of its own. That file is one the author linked in, and it reaches only the page on loopback, so the gap costs reproducibility, not confidentiality. Chromium can reach nothing else, and each request to another host is an `error` finding (`network_request_blocked`) in `check`, `frames` and `render`.

Two layers block, and Playwright's events report (slice 6; slices 1 and 2 routed every request through Node):
- Chromium runs behind a proxy address that refuses connections, bypassed only for the server's host and port, with `<-loopback>` removing the implicit loopback bypass and WebRTC limited to proxied UDP. Every request to another host, from the page, a worker or anything else, fails at once.
- Service workers are blocked in the context, so none can answer requests.
- Reporting: `requestfailed` on the context and `websocket` on the page, for `http(s)` and `ws(s)` URLs whose host is not the server's. Reported: HTTP requests from the page and its dedicated workers (scripts, stylesheets and their `@import`s, images, fonts, `fetch`, XHR), and WebSockets from the page and its dedicated workers. Only blocked, without a finding: requests and WebSockets from a shared worker, which Playwright does not report, and anything else the proxy refuses (WebRTC, preconnects).
- A blocked image is reported by the page too, at the JSX line that asked for it and with its clip; that finding replaces the network layer's (see Media: Images).

The server binds to loopback only and answers only requests whose `Host` is its own address (`127.0.0.1:<port>` or `localhost:<port>`), so a site that rebinds its DNS name to 127.0.0.1 cannot read the project through the user's browser.

Routing every request through Node with `context.route` cost more than it bought: with 111 modules, Node spent about 1.6 s of CPU during a 0.9 s boot across 8 workers (slice 2), and every extracted video frame is a request. Measured in slice 6, a one-frame render (boot, one capture, encode) of a 111-module project at 8 workers takes 1.10 s against 1.57 s with routing (best of 4, interleaved, on a shared machine at load 10–35). Lost: a request's finding arrives as an event after it failed, not before; findings are read when the command ends, long after.

**Rejected:** allowing the network: more forgiving, but frames can differ between runs and CDN fonts or images fail late.

**Why:**
- Reproducible renders; external assets are caught at the first check.

## Media

Images and footage are `<img>` and `<video>` elements in components, in one document; `src` is a bundler import (`import clip from "./clip.mp4"`) or the path of a file in `public/`. Images work as in any page; the runtime waits for them to decode. Video cannot be seeked frame-accurately in a headless browser, so `reel` extracts frames up front and shows the right one on each frame.

### Images: plain tags, decoded before capture

**Chosen:** `<img>`, SVG and CSS `background-image` from project files. Before each capture the runtime decodes every image the frame shows, and preloads and decodes images named in stylesheets and `style` attributes.

How it works (slice 6, ported in slice R5: `src/runtime/images.ts`), so the settle step costs almost nothing per frame:
- Capture calls `window.__reel.settle()` after each seek. It waits for `document.fonts.ready` and for the images the frame shows.
- Discovery runs once, on the first settle, over the video's whole tree: its `<img>` and SVG `<image>` elements, and every `url()` in an image property (`background`, `mask`, `border-image`, `list-style`, `content`, and custom properties) of the document's stylesheets (Vite's `<style>` per imported CSS file, `@import`ed and adopted sheets) and of `style` attributes. A stylesheet that appears later is read on the next settle; rules inserted into a sheet already read are not. Each stylesheet URL is loaded and decoded through a detached `Image` that stays referenced, so a rule that applies later (a class toggled on a frame, a clip shown after a seek) paints it on its first frame. Chromium serves the second request from the document's memory cache (checked in slice 6).
- Later frames look only at what changed: one `MutationObserver` on the tree reports added elements (their images join the set, and their own and their descendants' `style` is read, since React sets a new element's style before it enters the tree) and `style` attribute writes (that element's URLs are read when its `style` text holds `url(`: React writes `style` on every frame an inline style animates). Its callback keeps every record it is handed, and settle adds `takeRecords()`, so no change is lost. An image already decoded for its current `currentSrc` is skipped; one not yet decoded waits until a frame shows it (`checkVisibility()`), so an image in a hidden clip costs nothing before its clip shows. A `loading="lazy"` image is switched to eager, since `decode()` would otherwise wait for it forever. A `<picture>`'s `<img>` is decoded even without its own `src`.
- A broken image is a finding, not a hang: `missing_file` when the server answers 404 or 403, `media_unreadable` when the file exists but does not decode, once per URL, naming the candidate the browser selected (`currentSrc`), not the fallback `src`. It points at the element's JSX line (`data-reel-src`) and innermost named clip, or for a stylesheet at its file (Vite's `data-vite-dev-id`). The capture goes on without the image. An image from another host is `network_request_blocked` at its line; the network layer's report of the same request, which has no line, is dropped.
- **Animated images** are stepped by the frame in an `<img>` (see Animated images below). Elsewhere they are `animated_image` (error): an SVG with SMIL or CSS animation, and a GIF, APNG, animated WebP or AVIF in a stylesheet or an SVG `<image>`, play on the browser's own clock, so the same frame captured twice gave different pixels. The page reads each image file once: its first bytes give the format whatever its name (an AVIF by its major brand or any compatible one, as browsers read it); the browser's `ImageDecoder` counts the frames; an SVG's text shows `<animate…>`, `<set>` or `@keyframes`. The fix shows a raster in an `<img>`, animates the SVG's markup from the frame as JSX, or converts it to a video.
- Vite inlines a small imported file as a `data:` URL; such an image is inspected like a file. An SVG in UTF-16 is read by its byte order mark. A custom property keeps its value as written, so `url()` is read quoted or not.
- **An SVG shown as an image never loads other files**: browsers block an SVG image's external references (`<image href="photo.png">`, a `url()` to a file). The SVG's text is scanned for `href` and `url()` targets that are neither fragments nor `data:` URLs; each such SVG is `image_external_resource` (error). The fix inlines the files as `data:` URLs, or puts the SVG markup in the component as JSX.
- Not covered: an image URL that appears only in a computed value, never in a stylesheet or `style` attribute (a URL built in a custom property by script).

**Rejected:** a special image element: plain HTML is what agents write correctly.

### Animated images: stepped by the frame in the page

**Chosen:** a plain `<img src="sticker.gif">` (GIF, APNG, animated WebP or AVIF) shows, on each frame, the image's frame for the time since its enclosing clip's first frame (frame 0 outside every clip), looping. `data-hold` plays it once and keeps its last frame until the clip stops showing, as on a `<video>`. Capture and the viewer's live page do the same on every seek (`AnimatedImages` in `src/runtime/animated.ts`), so the viewer plays it as the render shows it.

How it works:
- Each seek reads the tree's `<img>` elements. One whose file (`currentSrc`, same-origin or `data:`) is not yet known is read once through `readImage` in `src/runtime/images.ts`, which the image check shares; a hidden one waits until a frame shows it. One still loading is decoded first (a lazy one switched to eager), since the browser picks a `<picture>`'s candidate only while it loads and `currentSrc` is empty until then. A still image is remembered as such in the same per-URL cache and costs a lookup per seek afterwards.
- An animated file keeps the browser's `ImageDecoder`. Its frame times come from decoding every frame once (the decoder reports a frame's duration only with the frame): each frame starts where the one before ends, and one loop lasts the sum. A delay of 10 ms or less counts as 100 ms, as browsers show it; the decoder reports the file's own delay, in whole microseconds, compared before converting. The file's loop count is ignored: reel loops unless `data-hold` says otherwise, so a sticker behaves the same whatever tool wrote it.
- Frame *n* shows the image frame `loopFrameAt(pts, end, s, hold)` (`src/runtime/frames.ts`) at *s* = (*n* − *start*) / fps: `sourceFrameAt` at *s* modulo the loop, or with `hold` at *s* itself, keeping the last frame from the end on. A render at another rate samples between frames as everywhere else.
- The swap is the footage swap: the element gets a `data-reel-image` id and a rule in an adopted sheet, `img[data-reel-image="2"] { content: url(blob:…) !important }`, which Chromium paints instead of the file's own animation, under the element's own box and styles. The frame is composed by the decoder (disposal and blending applied), drawn to an `OffscreenCanvas`, encoded as PNG (alpha kept), and decoded through a detached `Image` before the rule points at it; each frame is made once per page and kept, since a loop shows it again. The next frame is made while the current one is captured. A rule is dropped when its element leaves the tree or its file no longer animates. What a rule shows is keyed by file and frame index, so an element that switches files shows the new file's frame even at the same index. An author's `content: … !important` in a cascade layer beats the swap's unlayered rule and brings back the browser's clock: on every frame a stepped element shows, its computed `content` is checked after every rule of the seek is written (a class toggled on a later frame can bring the override in), and a mismatch is a `runtime_error` at its line, once per element, reported by capture; the viewer shows it from `reel check`, as for footage. A candidate selected for its density (`srcset="sticker.gif 2x"`) keeps its size: the rule's value is `image-set(url(…) <density>x)`, the density being the frame's width over the element's `naturalWidth`, and a change of density alone writes the rule again; Chromium rounds `naturalWidth`, so an odd-sized image at 2x may differ by under a pixel.
- With `data-hold`, the element is marked `data-reel-held` while its last frame is kept, and the probe reads that mark, as on a `<video>`: `dead_stretch` skips the kept frame, and a sticker that still plays is judged.

**Rejected:**
- Extracting frames with FFmpeg into the footage cache, as `<video>` does: an `<img>` may mount or change its file on any frame, while extraction runs once before capture from the media found at boot (`media_added_late` would then apply to images, which work as in any page); the cache's JPEG frames drop a sticker's transparency; and the viewer does not extract, so it would play a different picture. In the page, the decoder that composes the frames is the one that would paint the file.
- Following the file's loop count: a GIF that plays once in a browser is rare and the count is invisible to the author; `data-hold` states the intent in the markup.
- A converted `<video muted>`, the earlier fix: an extra step and file per sticker, and no transparency in H.264.

**Measured** (16-core machine, load 12–33, against `main` at `ba233bb`): a 1920×1080 video at 30 fps, 300 frames, a moving box and one 480×480 image.
- `reel render`, three interleaved runs: a 50-frame GIF stepped 7.79–8.16 s; the same GIF converted to `<video muted>` on `main`, the earlier fix, 8.21–8.40 s; a still PNG 7.33–7.63 s, on `main` 7.34–7.45 s.
- In one page, 300 seeks and settles, best of 5 passes: the GIF 0.15–0.16 ms per seek once its frames are made; its first pass 3.1–3.4 ms per seek against 0.23–0.37 ms, about 0.9 s per page to read the frame times and make the 50 frames, which each worker pays for the frames it shows. 200 still `<img>`s: 0.16–0.22 ms per seek, `main` 0.15–0.21 ms; a known still costs one lookup (before it came first, parsing each URL cost 0.5–0.7 ms at load 100).
- Seek and capture, one worker: the stepped GIF 33.7–34.8 ms per frame, unstepped on `main` 33.8–38.9 ms.

### Video: extract frames up front, swap them in by frame

**Chosen:**
- `<video src>` inside a clip. It shows the source from its clip's first frame, from the fragment's start (`#t=4`, default 0), until the source ends, the fragment ends (`#t=4,9`) or the clip stops showing; with `data-hold` it keeps the picture of its end until the clip stops showing, and `data-speed` changes the rate (see Footage timing below). Its sound is in the mix unless it has `muted` (see Audio). Placing a video is placing its clip: there is no `data-start`, and trimming is the standard media fragment, not `data-offset`.
- Before capture, FFmpeg extracts the frames the captured frames show into `.reel/cache/video/<content-hash>/<index>.jpg`, files in parallel, reused across runs.
- During every capture (`check`, `frames`, `diff`, `render`), the `<video>` element shows the source frame for the current frame as its content; nothing is copied to another element.
- Lint flags `autoplay`, `.play()`, `.pause()` and `currentTime` writes (see Checks: Ban animation not driven by `seek`).

**Frame mapping** (`sourceTime` and `sourceFrameAt` in `src/runtime/frames.ts`, shared by the page, the extractor and the mix):
- Video frame *n* shows source time *s* = offset + (*n* − *start*) · speed / fps, where *start* is the enclosing clip's first frame, offset the fragment's start and speed its `data-speed` (default 1); nothing outside the clip's window (cut by its ancestors') or from the fragment's end on, unless it holds: then from the fragment's end on it shows source time *end*, and past the source's end its last frame. A video outside every clip starts at frame 0.
- At *s* the video shows what a player shows: the last source frame whose timestamp is at or before *s* (with 1 µs tolerance for float error). Timestamps count from the container's start time, as FFmpeg's `-ss` does, so a source whose first timestamp is not 0 starts at 0 and its sound stays in sync; they come from the packets ffprobe lists (sorted into presentation order, edit-list-discarded packets dropped), so variable frame rates and any source fps map exactly. A container that stores no timestamp for some packets (B-frames in AVI) is probed by decoding instead (`best_effort_timestamp` of each frame), so the index follows the frames FFmpeg extracts (found in slice R5).
- Where it shows no frame (before the source's first timestamp, from the fragment's end, from the end of the source's last frame, outside its clip's window) the element is `visibility: hidden`: it paints nothing, its box included. It keeps its intrinsic size (a transparent SVG of the frame's display size), so layout does not jump when it starts. Every source is probed, also one that none of the captured frames shows, so a range render lays out the same.
- FFmpeg's `-ss t` returns the first frame at or after *t*, not the one showing at *t*; the two agree whenever *t* falls on a frame. The test compares against FFmpeg's decoded frames and their timestamps.

**Holding.** A capturing page never loads a `<video>` or `<audio>` file. A `MutationObserver` on the tree, installed before React's first render (`MediaHold` in `src/runtime/media.ts`), gives each such element `preload="none"` and removes `autoplay` (lint flags it; it would override `preload`) in its callback, a microtask, which runs before the browser's load algorithm in a later task; so the browser fetches nothing, not even metadata (checked in slice R5: the server opens no byte of the file). `src` stays, so selectors on it still match. A capturing page always holds; the live page of the viewer holds only `<audio>` and plays `<video>` natively.

**The swap** keeps the `<video>` element's box and styles authoritative. `window.__reel.useFrames(sources)` turns it on, for every capture, also when none of the captured frames shows a video. Each `<video>` gets a `data-reel-video` id and a rule in a stylesheet adopted into the document, `video[data-reel-video="3"] { content: url("/__reel/video/<hash>/17.jpg") !important }`. CSS `content: <image>` makes Chromium paint the element as that image (checked in slice 6), so `object-fit`, `object-position`, border radius, filters, transforms, and styles computed from the frame all apply unchanged. The seek sets the rule from the frame alone, after loading and decoding the source frame through a detached `Image`, so it is a pure function of the frame on every seek path; the next source frame starts loading while the current one is captured, if the next sample is among the captured ones (others may not be extracted). The server answers `/__reel/video/` from the cache itself, not through Vite's middleware, with a year's `max-age`: a frame's content never changes under its name. The entry's directory must lie inside the project after symlinks (resolved once per entry), and a frame is opened with `O_NOFOLLOW`, as every file the server answers with stays inside the project. An author's `!important` in a cascade layer beats the swap's unlayered one: `visibility` would show a video where it has no frame, `content` would hide its frames. The first time a video shows no frame its computed `visibility` is checked, the first time it shows one its computed `content`, each once, and a mismatch is a `runtime_error` at its line. The checks run after every swap of the seek has written its rule, so the page computes styles once however many videos there are (in slice R5, 1,000 videos in inactive clips took 1.6 s on the first capture when each read followed its own write, 47 ms batched); one placeholder image per size is decoded and shared. Only `src` is read: a `<video>` or `<audio>` with `<source>` children and no `src` is `timeline_invalid`.

**Discovery.** At boot, after the first render, the page reads every `<video>` and `<audio>` in the tree (`src/runtime/media.ts`): its enclosing clip, `src` as the URL path the page would load, the `#t=` fragment, `data-volume`, `data-loudness`, `data-speed` (resolving `fit`), a `<video>`'s `data-hold`, `muted` (a property: React never writes it as an attribute) and its JSX line, as `window.__reel.media`. Clips stay mounted, so that is every medium the video has. The pool reads it from the first booted session and places each on the captured frames with `src/media/clips.ts`. The CLI finds the file behind a URL path as Vite serves it (`src/media/files.ts`): `public/<path>` first, then `<path>` from the project root; one whose real path leaves the project is `missing_file`. A fragment that is not a time range (`#t=soon`, an end before the start) a `data-volume` that is neither a number from 0 to 1000 nor `frame:gain` points (see Audio: The mix), a `data-loudness` that is not a number above −70 and at most 0, or `loop` on a `<video>`, is `timeline_invalid` at the element's line, and the video does not mount, as with any placement reel cannot use. A `<video>` or `<audio>` that appears after boot, whose `src`, `muted`, `data-volume`, `data-loudness`, `data-speed`, `loop` or (on a `<video>`) `data-hold` differs from boot, or that leaves the tree, is `media_added_late` at its line, reported on the next settle: the mix and the swap follow the boot's reading, so it would play as it was then (a new element is held like the others, so it shows nothing and is not heard). A `src` that is a `data:` or `blob:` URL (what `import clip from "./clip.mp4?inline"` gives) is `media_unreadable`: FFmpeg reads files, not the page's memory. A fragment that names no time (`#t=`, `#t=,`) is `timeline_invalid` like any other that is not a time range. A `src` on another host is `network_request_blocked` at the element's line, found at boot: a held element never makes the request the network layer would report.

**Extraction** (`src/media/video.ts`):
- Only the source frames shown on the captured frames are extracted: the command names its frames to the pool (`captures` in `PoolOptions`: `render` its range or scene, `frames` its frames, `check` every frame from its first sample to its last, where `dead_stretch` looks between samples (with `--at`, only those frames); by default every frame). `check` also names the frames its alternate path seeks outside them (`visits`), since seeking a frame whose source frame was not extracted fails: a file the captured frames show is extracted for those too, and a file only a visit shows is not read, so the visit shows nothing there. Only files the captured frames show are located and probed: a file no captured frame shows (a screen capture still being written, used in another scene) cannot fail the command. Per file, the first and last source frame each video shows in each captured span are merged into ranges, minus frames already in the cache. Each run of missing frames is split into chunks of at least 48 frames, one FFmpeg process each, at most one per CPU over all files. A chunk seeks halfway between the frame before its first and its first, so FFmpeg's accurate seek makes that frame the first out; when several frames share the first one's timestamp, the chunk starts at the earliest of them, since no seek tells them apart (found in slice R5); and writes every decoded frame with `-fps_mode passthrough`, named by source index. Frames are therefore independent of the project fps and shared by every fps, range and clip.
- FFmpeg writes the images on the source's own clock (`-enc_time_base demux`): the default encoder time base is coarser, and a seek can shift two timestamps onto one tick, which drops frames (reported for a 30 fps VP9 WebM with a non-zero in-point; not reproduced with FFmpeg 9.0.2 here, where the test covers a 29.97 fps WebM).
- Each output frame gets its own timestamp (`setpts=N`): frames that share one in the source reached the JPEG encoder with equal timestamps in 44 of 400 runs of one extraction, 32 at a time, and it stopped with `Invalid pts`; with `setpts=N`, 400 of 400 succeeded (found in slice R8, as a `test/media-cache.test.ts` failure under load). Files are named by sequence, so the timestamps are read by nothing.
- Frames are JPEG, `-q:v 2`, scaled to square pixels at the display size and converted to BT.601 full range, which browsers assume for JPEG (without it a BT.709 source shifts colour by up to 15 levels). Measured in slice 6 on a 1080p30 source with grain, 300 frames:

| Format | Extract (one FFmpeg) | Disk per frame | Chromium decode per frame |
|---|---|---|---|
| JPEG `-q:v 2` | 1.7 s | 0.73 MB | 16 ms |
| PNG, compression 1 | 4.6 s | 3.7 MB | 44 ms |
| WebP q90 | 21.6 s | 0.71 MB | 49 ms |

  JPEG is lossy, but at `-q:v 2` well under the x264 CRF 18 that encodes the output.
- **Cache key:** the SHA-256 of the file's content, so a renamed file or a file in a `reel diff` base tree reuses the frames. The hash is remembered in `.reel/cache/video/keys/<sha1 of real path, size, mtime and ctime in ns, inode, device>`, so a warm run costs a `stat` and a small read per file and hashes nothing. Any write changes the change time, even when the mtime is restored afterwards, so the key cannot go stale. Nothing read from a file is published (key, `index.json`, frames) unless its identity is unchanged since it was hashed; otherwise the command stops (exit 2) and asks to run again. `<content-hash>/index.json` holds the probed timestamps and display size.
- **Concurrent runs** take `<content-hash>/lock` around probing and extraction (`src/media/lock.ts`); a second run waits up to 10 minutes, then finds the frames, or stops with an error naming the lock. The lock is held until every chunk has stopped, also when one fails. Each chunk writes into its own `tmp-<pid>-<random>/` and renames finished frames into place, so the cache never holds a partial frame; temporary directories left by a crash are removed under the lock.
- **Errors.** A missing file is `missing_file`; one FFmpeg cannot read, or that ends before a needed frame, is `media_unreadable`, each at the line of the first `<video>` that shows the file on the captured frames. Either way the video stays hidden and the render goes on. A failure of the cache itself (a directory that cannot be created, a frame FFmpeg cannot write: its error names the output path) stops the command with exit 2 and the failing path, since re-encoding the source would not help. A tool that dies without a message reports its exit signal.

**Rejected:**
- Seeking the `<video>` element itself (`currentTime` + `seeked` / `requestVideoFrameCallback`): no extraction step, but headless Chromium does not seek frame-accurately and frames differ between runs.
- A separate `<img>` over the video with copied styles: every property, animation and selector aimed at the `<video>` would have to be mirrored, and transforms or animations on it would drift.
- The `poster` attribute: it also respects `object-fit`, but the page cannot tell when a new poster has loaded.
- Extracting at the project fps with FFmpeg's `fps` filter: its rounding decides the mapping, frames depend on fps and offset phase, and slow sources store duplicates.
- Holding media through reel's JSX factory (adding `preload="none"` to the props): it covers only development builds, and React's order of setting `src` and `preload` is not specified.

**Measured** in slice R5 on the projects of slice 6, against the first version (commit `4685930`) on the same files: 300 frames at 1920×1080, 30 fps, 8 workers, best of 4 interleaved runs on a 16-core machine (load 30–50, mostly the runs themselves). The footage is 10 s of `testsrc2` with temporal noise of strength 20, heavier for x264 than slice 6's, so these totals exceed slice 6's; compare the columns, not the tables.

| Project | First version | Slice R5 | Capture alone, 1 worker (R5) |
|---|---|---|---|
| Solid background, one moving box | 3.40 s | 3.70 s | 34–48 ms/frame |
| Six 640×360 JPEG `<img>`s and a CSS background, moving | 5.42 s | 5.85 s | 64–74 ms/frame |
| One full-frame still of the footage below | 7.04 s | 7.54 s | 107–120 ms/frame |
| Full-frame 1080p30 footage with grain, warm cache | 12.55 s | 13.11 s | 116 ms/frame |
| The same, cold cache (300 frames extracted, 229 MB) | 15.18 s | 15.66 s | |

Every project costs 0.3–0.5 s more than the first version, the React page's boot (see Implementation: Vite serves the project to the page); against `main` before slice R5, renders of the solid and image projects differ by 0.05–0.18 s (best of 5) and capture alone is within noise. Capture alone with footage is within noise of the still: the swap costs nothing measurable per frame, since the next frame decodes while the current one is captured. Detailed full-frame content is what costs, in PNG capture and in x264.

**Cost:** disk space in `.reel/cache/video/` (a minute of 1080p footage is about 210 MB of JPEG frames), and an extraction pass the first time a frame is needed. The cache has no bound: evicting frames a later render needs costs an extraction pass, and which footage is still in use is the project's business. `reel doctor` reports the size of `.reel/`; deleting `.reel/cache/` is always safe, and `reel doctor` says so (not `.reel/` itself, which holds the user's review comments). A source faster than the project fps extracts frames no clip shows (a 60 fps source at 30 fps extracts twice the frames; in slice R5, 4 s of 640×360 at 120 fps in a 24 fps video wrote 476 frames for 96 shown, 12 MB, in about 0.2 s cold). Kept: the frames serve every fps and range afterwards, and encoding only the shown ones would need a per-frame selection in FFmpeg that no longer names files by source index; a source larger than the stage is extracted at full size.

### Footage timing: hold, speed, zoom

A screen recording must be timed against narration: it plays while a line is spoken, stands still until the line ends, then zooms into the part of the picture that reacts. That is two attributes on the native tag, the existing `#t=` trim, and one function.

**Chosen:**
- **Hold.** `data-hold` on a `<video>`: from where its picture runs out (the `#t=` end, else the file's last frame) until its clip stops showing, the picture stays on the frame showing at that point, the frame `#t=<end>` would start from. A freeze in the middle is a hold followed by the rest, two clips of a montage: `#t=0,6.2` held for as long as the freeze lasts, then `#t=6.2`. A hold is silent: the footage's sound stops where its picture does, also when its audio stream is longer. On an `<audio>` it means nothing and is ignored, silently: a sound that ends before its clip is the normal case (a voice line and the pause after it). The held picture is a still the author asked for, so `dead_stretch` skips it: the swap marks the element `data-reel-held` on those frames, a pure function of the frame, and the probe reads that mark, so footage that plays is still judged.
- **Speed.** `data-speed="2"` on a `<video>` or `<audio>` plays it at that rate, a number from 0.001 to 1000 (beyond them a clip's stretch of file overflows what FFmpeg reads): source seconds per second of video; a `fit` outside them is `timeline_invalid` too. `data-speed="fit"` plays the fragment `#t=a,b` over exactly its clip's frames, speed (*b* − *a*) · fps / frames of the clip (of the video outside every clip); without an end in the fragment it is `timeline_invalid`. The page resolves `fit` to a number at boot (`MediaInfo.speed`), so picture, extraction, mix and viewer share one rate. Sound keeps its pitch: FFmpeg `atempo` in the mix, in stages of 0.5× to 2× (one stage of 4× dropped a 5 ms click entirely), on the track cut at both ends of its source first, so nothing past a cut is heard, and padded with 0.5 s of silence, since `atempo` emits nothing for less than its window (one frame of a range at 0.5×); the output is cut after it; `playbackRate` with the default `preservesPitch` in the viewer, held to the 1/16–16 Chromium accepts; beyond that the viewer plays at the limit and its drift correction, measured in timeline seconds, seeks. The viewer does not probe files, so a held video whose sound outlasts its picture is heard through the hold there, not in the render; above 16× its sound and picture correct their drift separately and may differ by a few frames.
- **Units.** Times inside a file are seconds, as `#t=` and `reel frames <file>` give them, counted before speed; everything on the timeline (`frames`, `start`, `--at` on the video) stays frames.
- **Zoom.** `zoom(region, p)` returns a CSS `object-view-box` value: the whole frame at `p = 0`, `region = [x, y, w, h]` in the source's own pixels at `p = 1` (the default), linear in between, so `style={{ objectViewBox: zoom([1040, 560, 760, 428], progress(frame, 0, 30, ease.inOut)) }}` animates it. The whole frame is written in percentages (`xywh(calc(…px) calc(…px) calc(…% + …px) …)`), so it needs neither the source's size nor the element's. The element keeps its box and styles; Chromium draws the region from the extracted frame, which is at the source's display size, so the zoom is as sharp as the source: a 2160p recording zoomed 2× into a 1080p video maps one source pixel to one output pixel. It works on `<img>` too. A region of another aspect than the element is fitted by `object-fit` (contain for a `<video>` by default). A highlight in the source's pixels is an `<svg>` over the element whose `viewBox` interpolates the same way (the skill's media topic): linear interpolation is what keeps it on target, and an SVG's default fit is the video's `contain`. Rejected: a second function returning that view box, since it needs the source's size, which `zoom` avoids, and is four `lerp`s.
- **`media_ends_early`** (note, runtime): a `<video>` whose picture runs out (the fragment's end, the file's end, or both) at or before the start of its clip's last frame, without `data-hold`: from there it paints nothing. A picture that ends during the last frame is not early. Its span is the frames left without picture; its fix names `data-hold`, `data-speed="fit"` and the clip length that would fit. Sound is not judged: silence after a sound is no defect, and judging it made every narrated scene carry an opt-out. Judged by `reel check` from the probed frame times extraction already has (`src/media/ends.ts`), for each `<video>` a captured frame shows (with `--at` or `--range`, the clips on those frames, each over its whole clip in the scope).
- **`transition_same_footage`** (note, runtime): a clip that enters with a transition (`enter`) while a `<video>` in it and one in the clip before it, at any depth, show a picture of the same file (`MediaInfo.src`, the URL path the page resolves) on the same frames. Two moments of one recording then show at once, a double image while the picture moves (a page that scrolls in a screen recording). Its span runs from the first to the last overlap frame on which both show; its place is the entering `<Clip>`'s line; one finding per entering clip and file. Its fix names the hard cut: remove `enter`, so the clip starts where the one before it ends, and the montage grows by the overlap. A cut, different files, or a video that paints no picture on the overlap (not started, run out, before its stream's first frame) is not judged; neither is a file that cannot be read. Judged by `reel check` from the page's clips and media and the probed frame times, by the rule the page's `<video>` follows (`sourceTime`, `sourceFrameAt`; `src/media/transitions.ts`), so it costs no capture. Note, not error: a dissolve between two moments of one recording can be meant; there is no opt-out, as for `media_ends_early`, so a deliberate one is kept and said. Evidence (2026-12-07): an agent crossfaded two clips cut from one screen recording, saw both pictures at once while the page scrolled, and added a `cut` flag of its own to its scenes.

**Rejected:**
- A time map (source time as any function of the frame, set from a component): the most general, but the mix and the extractor need each medium's timing before capture, so the page would be seeked at every frame at boot, and the agent would write the arithmetic the two attributes spare it.
- A separate freeze attribute (`data-freeze="6.2"` with a length): a hold and a continuing clip say the same with the names that exist.
- Holding by default: a clip that outlasts its footage is as often a mistake as a wish; the note asks which.
- `playbackRate` as the speed: React writes it as no attribute, and TypeScript's JSX types lack it; `data-speed` sits beside `data-volume`, which the mix already reads.
- `transform: scale` with a computed `transform-origin` for zoom: mapping source pixels needs the source's size, the element's size and its `object-fit`. Cost of `object-view-box`: Firefox and Safari do not support it, so the viewer there shows the whole frame; capture is Chromium.
- Pitch following speed (`asetrate`): recordings carry speech, which then sounds wrong.
- A `Montage` that cuts on its own between clips of one file: an `enter` the author wrote would then do nothing, silently. Lint for adjacent clips with one file: `src` is often a template string or set inside a component, and only the page knows which clips are adjacent and when each video shows.

**Measured** (16-core machine, load 20–30, best of 8 interleaved runs; `main` at `bdef8f0`):
- Sync: `atempo` overlaps windows of tens of milliseconds, so a 5 ms click sped up 1.5× or 2× starts 7–16 ms early; 0.5× smears its onset up to 59 ms early with the peak 10–19 ms early. Picture and sound agree within half a frame at 30 fps at 1.5–2×. The test allows 17 ms.
- Sharpness: a 2× zoom of a 3840×2160 recording into a 1920×1080 video matches FFmpeg's own crop of the source at 45.7 dB PSNR (JPEG extraction is the only loss); of a 1920×1080 recording, 37.8 dB against a lanczos upscale: legible, softer.
- Speed: 360 frames of full-frame 1080p30 footage render in 5.03 s on `main` and 5.05 s here (about 71 fps), `reel check` in 2.97 s and 2.91 s. The footage scenario (386 frames, a hold, a zoom, two voice lines) renders in 5.46 s and checks in 3.10 s. Hold and speed change only which extracted frame a seek names; zoom is a style.
- Not yet bounded: extraction writes every source frame between the first and last a clip shows, so a fast rate extracts frames no capture shows (ten minutes of 30 fps footage at 20× would write about 18,000 JPEGs for 900 output frames). Encoding only the shown indexes is the fix when a project needs it.

**Seeing the footage** is `reel frames <file>` (see Agent surface: Eyes): a sheet of the source with times and a pixel grid, and the times and boxes where the picture changes.

## Checks

`reel check` is the agent's one verification step. It type-checks the project, lints its source, then seeks a sample of frames and measures the page. All of it reports one finding shape.

### One finding schema for every check

**Chosen:**

```ts
type Finding = {
  code: string;                       // stable snake_case id, e.g. "text_overflow"
  severity: "error" | "note";
  frames?: [first: number, last: number];  // span in frames of the video (of the clip, with --scene); absent for static findings
  clip?: string;                      // name of the innermost named clip showing the element
  clipFrames?: [first: number, last: number];  // `frames` counted from `clip`'s first frame, as useFrame() counts in it; reel check sets it on a finding with both
  file?: string; line?: number;       // source location: for a measured finding, the JSX element that rendered the element
  rect?: { x: number; y: number; w: number; h: number };
  message: string;
  fix?: string;                       // concrete change; on a note, a suggestion for when its problem was not meant
};
```

Findings from a sweep merge into spans and are reported only if they persist past a per-code minimum. Observations of one code at one place (file, line, clip, and the element's index among those its line rendered in its innermost clip) on consecutive sampled frames form one span, and a sampled frame without it ends the span. The catalog's severities and persistences are one table in `src/checks/findings.ts`.

- `error`: the render is wrong or broken whatever the author meant (it throws, differs between runs, misses a file, or cannot be placed). Must be fixed; a command that reports one exits 1.
- `note`: advice on readability or taste from a rule that cannot know the author's intent. The agent changes what it did not mean and keeps a deliberate design as it is, saying why in one line. Exit 0.

Text output: `reel check` starts with a line that counts the findings, `1 error · 2 notes (optional: change what you did not intend, keep the rest) · 20 frames sampled`, or `no findings · 20 frames sampled`; then each finding on one line, led by its severity, and its fix on the next, as `fix:` after an error and `if not intended:` after a note. A line reads `error nondeterministic_frame (src/scenes/principle.tsx:14, f975–f1255, 03-principle +120–+400, 42×42 px at 39,59): …`: the JSX line, the frames, the clip with its own frames, and the rect. Scene code counts frames from its clip's first, so a finding gives both: the video's frames find the moment in a sheet or `inspect`, the clip's find it in the code. Frame numbers in messages count as spans do, from the clip's first frame with `--scene`. Line breaks in a message (an error the page threw) print as spaces; `--json` keeps them.

**Rejected:** a `selector` naming the element, as the first version had: the source line is what the agent edits. Elements rendered from one JSX line (a list) share it and are told apart by `rect`.

**Rejected:** three severities (`error`, `warning`, `info`), and `data-allow-overflow`, `data-allow-overlap` and `data-hold` outside media to silence findings.

**Why (two severities, 2026-12-08):** an agent that works around reel to silence a finding is worse than a missed bug. The loop said "fix each warning, or keep it on purpose and say why", which agents read as an order: a false positive became a workaround, such as opacity fades replaced by overlays. A note now says in its name, its count line and its `if not intended:` fix that it is optional. `data-allow-overflow`, `data-allow-overlap`, and `data-hold` on elements other than a `<video>` or animated `<img>`, only silenced codes that are now notes: a markup step whose sole purpose was silencing, which agents spread over every scene (see Motion defaults: one entrance, one transition). A kept design now stays as it is and the note shows again. `data-hold` on a `<video>` or animated `<img>` stays: it changes the picture, and `dead_stretch` skips the hold it asked for.

### Measured findings point at the JSX line

**Chosen:** every host element in the page carries the file and line of the JSX that created it, as a `data-reel-src` attribute. The probe reads it; `inspect`, findings and the viewer's outlines use it. The attribute is added by `reel`'s own JSX runtime, which the project is compiled against in development mode: the compiler passes each element's source position to the JSX factory, and the factory adds the attribute to host elements (a string `type`) before handing over to React's.

**Rejected:**
- A source transform that rewrites the JSX: an AST pass per file for what the compiler already provides.
- Generated CSS selectors: a round trip from a selector to the line that the agent has to make itself.

An element without the attribute (made by code not compiled against `reel`'s JSX runtime: a component shipped prebuilt in a dependency, or `innerHTML`) takes its nearest ancestor's line, the closest JSX the agent can edit.

**Checked in slice R1:** Vite 8's development JSX transform (Oxc, through `@vitejs/plugin-react` 6 with `jsxImportSource: "reel"`) imports `jsxDEV` from `reel/jsx-dev-runtime` and passes `{ fileName, lineNumber, columnNumber }` for every element. `fileName` is the module's real path; the runtime cuts the project root from it, so the attribute reads `src/scenes/intro.tsx:9`. `reel`'s own `Reel` and `Clip` receive it too, so a `timeline_*` finding names the line of the offending element. An element of the author's own component keeps its props as written; the factory keeps its line beside it (a `WeakMap` keyed by the element), so a component placed directly in a `Montage` is reported at its own line, not the montage's (found by the R7 evals). The factory hands over to React's `jsx`, not `jsxDEV`, so it works with either React build.

### Types are the first check

**Chosen:** `reel check` runs the TypeScript compiler over the project (the project's own `typescript` and `tsconfig.json`) and reports each diagnostic as `type_error`, with file and line. It runs beside the browser boot, so it adds no wall time unless it is the slower of the two. A wrong prop on `Clip`, a missing import and an unknown export of `reel` are all found here, before a frame is drawn.

How (slice R4, `src/checks/types.ts`): `tsc --noEmit --pretty false -p <project>` from the project's `typescript` package, else from `reel`'s own (TypeScript 7, a native compiler: 0.09–0.11 s on the scaffold), parsing `file(line,col): error TSnnnn: message` and its indented continuation lines. A project without a `tsconfig.json` is not type-checked. A syntax error fails both the compile and the page's boot; it is reported once, as the `type_error`, and the page's `runtime_error` for that file is dropped.

**Rejected:** leaving types to the editor: an agent has none.

### Ban animation not driven by the frame, statically and at runtime

**Chosen:** animation is allowed when it is computed from the frame (`useFrame()`, or a CSS animation, which `seek` positions); animation on any other clock is not. Two layers:
- Static lint flags the known patterns: `setTimeout`, `setInterval` and `requestAnimationFrame` (`timer_or_raf`); `Date.now`, `new Date()`, `Date()`, `performance.now` and `Math.random` (`nondeterministic_api`); CSS transitions in stylesheets, inline `style` objects and `el.style` writes (`css_transition`); `autoPlay` on `<video>` or `<audio>`, and `.play()`, `.pause()` and `currentTime` writes on a media element (`media_playback_call`). CSS `@keyframes`, infinite ones included, stay allowed.
- A runtime determinism check renders each sampled frame twice: once arriving from earlier frames only, once after visiting other frames. Any pixel difference is an error: the frame is not a function of the frame number.

The page's clock is fixed (`Date` stands at 0) but its timers run (see Rendering: Seek by rendering, fix the clock), so a timer moves what is shown by wall-clock time. Lint names the call; the determinism check sees the effect where lint cannot: a timer reached by a computed name or inside a prebuilt package, a module variable changed in render, data that differs between page loads. `test/fixtures/checks/nondeterministic_frame` holds both kinds of timer.

**Lint reads source, never greps it** (slice R4, `src/checks/lint/`). It reads every script (`.ts`, `.tsx`, `.js`, `.jsx` and their module variants) and stylesheet under `src/`, each once: scripts with `oxc-parser` as TSX, CSS with `css-tree`, so comments and strings never match, and types never do (`ReturnType<typeof setTimeout>` is no timer; a `declare`d name is skipped). A script that does not parse is left to the type check, which reports it at its line. A light scope analysis (`scope.ts`) follows names: a local named `performance` is not the global; `const p = performance; p.now()`, `const { now } = performance` and `globalThis["Math"]["random"]` are. Lint does no general data flow; what needs evaluation is left to the browser. A false positive sends an agent to fix code that is fine, so every known false positive is a bug; a false negative is fixed only when a simple, local analysis catches it.

Decisions where a rule could go either way:
- `new Date(…)` with arguments is a fixed date, a function of its arguments, and allowed; `new Date()`, `Date()` and `Date.now` read the clock.
- `css_transition` fires on `transition`, `transition-duration` and `transition-delay` (vendor-prefixed too) with a duration or delay other than zero, per comma-separated transition; `transition: none` (with a time or not), `transition-property` and `transition-timing-function` never animate. A `var(--x)` is judged by every value any stylesheet declares for `--x` (CSS is global in the page), else by its fallback. Inline `style` objects count on host elements only (`<div style>`): a component's `style` prop is its own to use. A later property overrides an earlier or spread one, as in the object. An `el.style` write (`el.style.transition = …`, `setProperty`) is judged by the same rules as a declaration, `var()` and prefixes included, and counts only where `el` is known to be an element: a ref passed to a host element, `useRef<HTMLDivElement>()`, a value typed or cast as an element, `document.body`, or a `document` lookup.
- JSX props are read as React receives them: attributes and spreads of object literals in order, a later one overriding; a spread lint cannot read drops what came before it. `autoPlay` set to a surely falsy value (`false`, `null`, `undefined`, through a binding too) is off.
- `media_playback_call` fires only where the receiver is known to be a media element: `useRef<HTMLVideoElement>()` (or `HTMLAudioElement`, `HTMLMediaElement`) and its `current`; a binding passed as `ref` to a `<video>` or `<audio>` (that binding, found by a first walk of the file, not every name spelled alike); the parameter of a callback ref on one; a value typed or cast as one; `querySelector`, `querySelectorAll` and `closest` with a selector whose last compound names `video`, `audio` or the `id` of one in the file's JSX; `getElementById` of such an id; `getElementsByTagName`; `createElement("video")`; `new Audio()`. Lookups count on `document` or an element only, not on a same-named method of the author's own. `autoPlay={x}` is judged by what `x` is bound to. A timeline's `play()` and an animation's `currentTime` are not media; a media element reached some other way is left to the determinism check.
- `font_not_declared` judges the families before the first generic or declared family; later ones only fill in missing glyphs. A family counts as declared by an `@font-face` in any stylesheet under `src/`, in the CSS of a package a script imports (`import "@fontsource/inter"`), or by `new FontFace("Name", …)` in a script, unless lint sees the face dropped: its value, through `.load()` and `await`, discarded, or bound to a name used only that way. A face that is never added to `document.fonts` does not render (found in R7's review). Any use lint cannot follow (an argument, a `then` callback, a return, an export, by declaration or by `export { face }`, a binding lint cannot tie its uses to, such as a `var` declared again, and anything in a file with a `namespace` body or `import x = …`, which the scope walk does not enter) counts as added: lint does no general data flow, and a false finding costs more than a missed one. Unlike the first version, a font declared for another clip counts: in one document every stylesheet applies everywhere.
- `external_url` covers `http(s):` and `//` URLs in imports, in a JSX `src` (any element), `poster` (`<video>`) and `href` (`<link>`, SVG `<image>`, `<use>`, `<feImage>`; an `<a href>` loads nothing), and in `url()`, `@import` and `image-set()` in stylesheets and inline style strings, read from the parsed CSS value, so a string that only contains `url(` loads nothing.
- `missing_file` (lint): a relative import of something other than code (a stylesheet, an image) with no file next to the importer; a relative `url()` in a stylesheet with no file next to it; an `@import` (string or `url()`) that names neither a file nor, bare, a package; packages are found as Vite finds them, through `exports` under the `style`, `import`, `module`, `default` and `require` conditions, else the `style`, `module` or `main` field (this also finds a package's fonts for `font_not_declared`); a URL in a JSX attribute or inline style naming no file in `public/` or the project, as Vite serves them: the page has `<base href="/">`, so `logo.png` and `/logo.png` both name `public/logo.png`. A missing code import is the type check's.

Lint over 200 scene files and 200 stylesheets takes 41–45 ms warm and 108 ms on a cold first run (measured in slice R4); on the scaffold, inside `reel check`, 24 ms.

**How the determinism check visits frames** (slice R4, `src/checks/determinism.ts` and the sweep in `src/checks/check.ts`). The samples are cut into consecutive chunks of at most eight by index, as even as they divide (17 into 6, 6 and 5, not 8, 8 and 1), whatever the worker count, and each chunk is one unit of work with two fresh views (`Session.open`: a new browser context in the worker's Chromium, so empty storage, its own page load and its own mount). A worker's first `open` takes the page the worker booted, which has only mounted, as a fresh view has, and saves a page load (not when boot reloaded it at the video's size: it keeps what the first mount stored); the session loads another page for its own captures only if it needs one later (`refine`'s frames):
- the forward view seeks the chunk's samples in ascending order, as `render` seeks its chunk; it shows the frame every check measures;
- the alternate view, for the chunk's first sample *n* only (see Only each chunk's first sample is compared below), seeks *n* − 1, *n*, the frame before the innermost clip on screen at *n* (or frame 0), and the frame after that clip's last (or the video's last frame), then *n* again, all in one call to the page, so the page draws only *n*; it does so while the forward view seeks, captures and measures the same sample. A frame on that path that throws is that frame's failure, not *n*'s: reported at its own frame when it lies in the checked frames (a sampled one reports itself), and *n*'s comparison is skipped. When one of the two views fails to open, the other is still used: the forward view's checks run without the comparison. The alternate view is closed after its sample.

**Only each chunk's first sample is compared** (2026-12-08). The alternate view's path and capture cost the same page work on every sample, whatever they found: on the 87 s video of `test/bench/setup.ts`, with the other changes of that day in place, comparing every sample took 10.3 s and 95.7 s of CPU, and comparing each chunk's first sample 9.0 s and 70.4 s (one interleaved series of 5 runs, median wall time). The owner's stance: fewer checks are acceptable, false findings are not. The bugs the comparison exists for are gross: a timer lint cannot see, a module variable or ref changed in render, data that differs between page loads. Each changes most frames of its clip, so the first sample of a chunk inside that clip shows it. Chunks are at most eight samples, about 4 s at 2 a second, so a clip of 4 s or more holds a chunk's first sample.

What it loses: a frame that is no chunk's first sample is never compared, so in a 17-sample scaffold 3 frames are, not 17, and in the 87 s video 24 of 188. A clip shorter than a chunk may hold no first sample at all and is then not compared. A difference that shows only on some frames of a clip (a picture that differs only when revisited, an edge whose history matters only at some scales) is caught only when a chunk's first sample falls on one. `test/fixtures/checks/nondeterministic_pixels` relied on every sample: at 2 a second its chunks start at frames 0 and 19, and 19, its edge clip's last frame, draws alike on both paths, so its test pins `--samples 4` (chunks starting at 0 and 17). `frame_history` is reported at frame 0 only, not over f0–f19. Every `nondeterministic_frame` fixture still yields the code. `--samples 4` doubles the compared frames, as it doubles the samples.

A pixel difference (more than 2 levels in a channel) is `nondeterministic_frame`, with the frame span and the bounding rect of the differing pixels. Each view captures a *fingerprint* of the frame: the JPEG at quality 90 that `render` hands its encoder, compared byte for byte. Equal fingerprints are equal frames; when they differ (after the confirmation below), both views, which still show the frame, capture PNGs, and those are decoded and compared (`src/checks/png.ts`). The finding names the JSX line and clip of what changed, from both views' probes: the outermost elements inside the rect whose box, opacity or text differ between the views; else those that differ anywhere, since the probes run after the captures and content moving on its own clock may have left the rect by then; else the elements that drew the rect, from the forward view's probe: the topmost visible element that paints over all of it (its box rounded outward to whole pixels, so an anti-aliased edge pixel is its box's) and every element above it that paints inside it, or, without one that covers it, every element that paints inside it. When these share one line, `file` and `line` name it; the message names up to three elements by tag and line. The message also names the likely cause, since a bare "pixels differ" left the agent guessing (found by an agent's video: an `<img>` logo and a 1 px edge under a fractional scale, each without a line): an element that differs is state or a clock; otherwise the pixels changed while every box, opacity and text stayed: inside an image that covers the rect (`img`, `svg`, `canvas`, `video` and other replaced elements: a picture that differs between loads or visits, or decoded or resampled otherwise), or in what the probe does not compare (a colour, a sub-pixel offset or scale, or a layer under `will-change: transform`, which Chromium keeps at the scale it first drew it at). `test/fixtures/checks/nondeterministic_pixels` holds one of each, reproducible on every run: a picture and a scale that depend on the frame drawn before; no element's box differs in either. The attribution runs only when the captures differ, so equal samples, nearly all, pay nothing.

**Raster noise is not a finding.** While no element's box, opacity or text differs, a difference in at most 0.01% of the frame's pixels (207 at 1920×1080) is dropped (`RASTER_NOISE_SHARE` in `src/checks/determinism.ts`). Found by an agent's video, a product walkthrough whose rows dimmed in turn: the check reported 1 px differences, and the agent replaced `opacity` with background-coloured overlays to get rid of them. Reproduced on main, the cause is neither opacity nor an SVG icon shrinking in a flex row: plain content with both (nested and animated opacity, fractional widths, a fractional scale and translate) gave equal captures on both paths at all 310 samples. The cause is a compositor layer (`translateZ(0)`, `will-change: opacity`, `backdrop-filter`, an image under a transform) under a scale that changes from frame to frame: Chromium rasters the layer apart from the page and its edge pixels depend on the frames drawn before. Measured with every frame sampled, the false findings differed in 1–15 pixels by more than 2 levels (up to 15 levels) at 1920×1080, and in up to 103 pixels (up to 53 levels) at 3840×2160 on the same content at twice the size: at most 0.0012% of the frame. Real differences on the fixtures are 164 pixels (0.28%, an edge under a scale that depends on history, 38–76 levels) to 3200 pixels (255 levels, a box moved by a timer or by state). `test/fixtures/checks/composited_scale` reported 4 or 5 of 90 samples before and none after. What it costs: a difference that changes no box, opacity or text and covers at most 0.01% of the frame is missed, such as a small icon whose picture depends on the frames before; a gross one (a timer or state that moves, shows or changes content) still changes an element or covers far more pixels.

`will-change: transform` under a changing scale is a real difference, not noise, and stays a finding: Chromium keeps such a layer at the raster scale of the first frame it drew, so a render's frames depend on where each worker's chunk starts. On a panel zoomed from 1 to 1.2, the forward view's capture differed from a fresh page's in 18,635 pixels by up to 133 levels, and the fresh page matched the same panel without `will-change`. The message names it and the fix removes `will-change`, which a rendered video does not need.

**Rejected:** `--disable-threaded-compositing`, which removed every difference above, including `will-change`'s, but failed 4 of 4 checks of another video with `Unable to capture screenshot` or a page that did not settle in 30 s. `--disable-gpu`, `--enable-gpu-rasterization`, `--enable-low-res-tiling` and `--disable-features=RasterInducingScroll` left the same findings.

**A difference is confirmed after two animation frames** (found by the R7 evals). When the two captures differ, the alternate view waits two animation frames and captures again; only a difference that remains is reported. The alternate view seeks its path without capturing. When a frame on the path moved an anti-aliased edge outward (a later frame under a slow, frame-driven `scale`) and the sample moves it back, the capture right after the sample's seek sometimes kept, along that edge, the pixels of the last frame the view had captured: a one-pixel column at the end of each grid line of a chart, up to 12 levels off, beside axis labels (without the labels, none in 4 checks). Two animation frames later the same page showed the forward view's pixels, as did a fresh page seeked straight to the frame. Measured on a plain HTML page with the same flags and CDP captures, 32 samples per run, a capture after each: with frame 239 seeked between two captures, 58 of 96 samples differed; with a wait of two animation frames after the final seek, 0 of 160; with `--num-raster-threads=1`, `--disable-gpu`, `--disable-gpu-rasterization` or without `--disable-partial-raster`, 42–58 of 96. Render captures every frame it seeks, so no frame it encodes follows an uncaptured seek. State and clocks still differ after the wait (the timer and history fixtures report as before), and a sample whose captures are equal, nearly all, never waits.

**Cost:** state that shows on a frame only after another path and reverts on its own clock within two animation frames is missed: in review, a box that turned red at a frame only after frame 19 was visited, and blue again two `requestAnimationFrame` callbacks later, was reported in 5 of 5 checks before and 0 of 5 after. Reverting on its own needs a clock, which lint reports where it can see one. Narrowing the retry to differences made only of pixels the alternate view's last capture showed was tried and rejected: the stale pixels can come from an older raster (a grid line's edge showed background where the last capture showed the edge), and the scale fixture was reported again in 2 of 20 checks. A false finding costs more than a missed one. Rejected: waiting before every alternate capture (about 33 ms per sample) and a tolerance, which would have to exceed 12 levels where raster noise is 2. Before, 9 of 10 checks of the eval's chart and 9 of 10 of `test/fixtures/checks/slow_scale` reported it (one to six samples each); after, 0 of 20 of each.

What it guarantees: each chunk's first sample is compared between two independent mounts; between arriving forward and arriving backwards (from inside another clip where there is one); and between a first and a second visit, after its unsampled neighbour frame was visited. State kept across renders (a module variable, a ref), clocks and timers lint cannot see, and data that differs between page loads all show, unless what they change reverts on its own within two animation frames of a seek (see the confirmation above). The result depends only on the sample list: the same for any worker count. What it does not guarantee: frames between samples are not compared; a difference within the raster noise tolerance (above) is missed; a difference too small to change the fingerprint is missed, as it would not reach a rendered video either; a frame that differs only when it is the first a fresh page seeks is caught at each chunk's first sample only; a timer-driven change shows only where the two captures of a sample fall on different ticks. Measured in slice R4: a box moved by a 1 ms interval differed at every sample of its clip in 5 of 5 runs alone, and at most samples (one split span) under the parallel test suite.

Measured in slice R4 on the scaffold at 1920×1080 (per chunk of eight samples, one worker): the two views open in 230–330 ms (in parallel, a page load each through Vite), a forward seek and capture takes about 37 ms, the checks of a sample 50–75 ms (the probe, and the contrast check's two clipped captures), the alternate path's seeks 12 ms and its capture 40 ms.

**Rejected:**
- Static lint only, or a large rule list: neither catches state kept between renders or a library's own clock.
- Pausing the page's clock again, so timers never fire: React reveals suspended content on a timer (see Rendering: Seek by rendering).

**Why:**
- One mechanism covers a class of bugs no rule list enumerates; static rules stay few and give early, located fixes.

**Cost:** one extra JPEG capture and one call that seeks four or five frames per chunk, on its first sample, beside the forward view's work, plus up to two page loads per chunk of at most eight samples (a worker's first view is its booted page). See Implementation: the budget table for `reel check` on the scaffold.

### `reel diff` compares against a git revision

**Chosen:** `reel diff [--base <rev>] [--at <f,…>] [--workers <n>]` (default `HEAD`) compares the working tree's frames with a git revision's.
- Base frames: capture the same sampled frames in the revision's tree and cache them on disk, so a second run captures only the working tree. The base capture reuses the project's `.reel/cache/video/`.
- Edited clips: clips whose source changed between the revision and the working tree, uncommitted and untracked changes included (see "Which clips are edited" below).
- Findings: pixel changes outside the edited clips' frames, or outside their boxes, are a `note` (`unexpected_change`). Changes inside are a `note` too (`expected_change`) with their rects, so the agent sees what its edit did. Each names its `clip`, its frames, and in `file`/`line` the JSX line of the element whose box best matches the change.
- Not a git repository: `error` (`diff_needs_git`). `reel init` never runs `git init`; version control stays the user's choice.

How it works (slice R8, `src/diff/`; ported from the first version's slice 7, which compared modules):
- **The base tree** is exported, not checked out as a worktree: `git read-tree` of the project's tree into a temporary index file, at the project's path in the repository (`--prefix`) and with the commit's attributes (`GIT_ATTR_SOURCE`), so line endings and checkout filters apply as a checkout of that commit would, then `git checkout-index --prefix` into `.reel/cache/rev/<tree id>/tree/`, through a temporary directory renamed into place. The repository's index, refs and `git worktree list` stay untouched, and nothing in git refers to the cache, so deleting `.reel/` by hand leaves nothing behind. Checkout filters apply as in a normal checkout. The key is the project's tree id at the commit (`git rev-parse <commit>:<prefix>`), so a project in a subdirectory of the repository works, and commits that leave the project alone share one export.
- **What git cannot export** stops the command with exit 2, naming the path: a submodule (gitlink) inside the project, and a Git LFS pointer (a small file starting with the LFS spec line, left when git-lfs is not installed).
- **What git does not hold is borrowed from the working tree.** The base is an npm project and needs its `node_modules/`: the base tree gets one symlink to the working tree's. Ignored files (large media kept out of git) have no version at the base either: each ignored file, also one inside an ignored directory, is hard-linked (copied where links fail), unless the base has something at that path; a symlinked directory would put footage outside the base tree, where the server does not look for media. Entries an earlier run borrowed that are no longer ignored are removed. A change to a borrowed file therefore shows on neither side, and the base renders with the working tree's dependencies, as it renders with the running `reel`. The base's server may serve files of the working project (the symlinks' targets) and serves extracted footage from the working project's `.reel/cache/video/` (`cacheRoot` in `PoolOptions`). Measured: the symlink takes 0.3 ms; `npm ci --prefer-offline` of `react`, `react-dom` and a linked `reel` took 0.5–0.7 s with npm's cache warm, more with `reel` and its dependencies from the registry, and needs the network without a cache.
- **Base frames** live in `.reel/cache/rev/<tree id>/frames/<video>/<key>/`, one set per video so diffing one does not prune another's,, keyed by the reel version and the build time of its page runtime, the Chromium build, and the borrowed entries (a file's size and mtime; for `node_modules/`, the mtime of `node_modules/.package-lock.json`, which npm rewrites on every install, since statting every installed file costs more than the capture it saves): `<frame>.png`, `<frame>.json` (the frame's layout from the probe: the box of each clip it shows, and every painting element's box and clip) and `info.json` (size, fps, length, clips). A frame is complete once its PNG exists; files are written through a rename, and a batch's images are staged until the whole batch has shown no error. A warm run whose frames are all cached boots no base browser. Frame sets of other keys not used for 10 minutes are removed, so one base keeps one set however often a borrowed file changes. Concurrent runs take turns on `.reel/cache/rev/<tree id>/lock` (`src/media/lock.ts`, 10 minutes); the second finds the frames.
- **The cache is bounded.** Each run marks its tree as used (the mtime of `.reel/cache/rev/<tree id>/used`) and then removes the exported trees beyond the three most recently used (each moved under its lock into `.reel/cache/rev-removed/`, which no run lists for trees, and removed there: removed in place, or moved aside among the trees, a second run's attempt at a lock in it dropped a file into the directory being removed and the removal failed; an entry a crash left there is removed after 10 minutes), skipping a tree used within the last 10 minutes (a run reads its frames after releasing the lock) and one whose lock another run holds.
- **When the base shows nothing to compare**: a revision without the project or without the video's file (`absent`), or with another canvas size, makes every sampled frame wholly changed, and every change is expected, with a message that says why. A base that does not boot with the current `reel` (a component that throws), or that reports an error while captured (footage or an image it cannot find), stops the command with exit 2 and the base's messages; its frames are not cached, since a boot can also fail under load. A working video shorter than the base, also one whose canvas size changed, is told so: one `expected_change` spans the base's frames past the working end, which no working sample reaches.
- **Which frames.** The working tree's sample grid (`sampleFrames` in `src/checks/sample.ts`, as `reel check` samples), or `--at`. Each working frame is paired through a clip on screen in both trees, at the same frame local to that clip (`src/diff/pair.ts`): the innermost clips on screen first, those not edited before edited ones, then their ancestors, then the video itself at the same frame. A clip's counterpart is the base clip of the same name, or at the same place in the clip tree when it has none. The first whose mapped base frame it shows decides. An agent that lengthened the intro is told about the intro's new frames only: later clips are compared at their own local frames. Cost: an enclosing clip's own animation over a child that moved in time shows as a change of the enclosing clip.
- **Which clips are edited** (`src/diff/edits.ts`, `src/diff/content.ts`). Changed files come from `git diff --name-only <commit>` and `git ls-files --others --exclude-standard`, inside the project and outside `.reel/` and `node_modules/`. Another video's file (`src/video.tsx`, `src/videos/*.tsx`) that the compared video does not import is dropped, in either tree, so a sibling video changed or deleted edits no clip of this one. Every clip's element carries its `<Clip>`'s JSX line (`ClipInfo.source`). A clip shows that file, and what the names used in that `<Clip>` element reach: each name is looked up by lexical scope in that file, an import is followed through every project file it reaches (imports and the URLs scripts and stylesheets load, as lint reads them, in both trees, so a deleted file is reached as before), and a declaration of the file is read for the names it uses in turn. Every string the element and those declarations spell out counts as a URL or path too (`<img src="/logo.svg">`). What decides the element around it, up to its function, counts too: the opening tags of the JSX around it (a wrapper's style, a context provider's value), the conditions that show it (`flags.badge && <Clip>`, an early `if (…) return`), and a call it is an argument of. `<scenes.Intro />` names `scenes`. A clip is edited when one of the files it shows changed, or when its enclosing clip is. Where the source cannot tell, the clip is edited by every change: the element names a parameter of a function around it (`props.children`, a clip made per item of `scenes.map(…)`), or its line holds no element, or it is kept in a variable or array and rendered elsewhere (perhaps inside a provider the walk does not see); and a clip outside every other clip that is not rendered by `src/video.tsx`'s default export itself, since its caller may wrap it (a context provider around `<Scene />`) where no clip's source shows it. Changed files that touch every clip: any stylesheet and what stylesheets under `src/` load (CSS is global in the page), `package.json`, the lockfile and `tsconfig*.json`, and a file under `src/` or `public/` that no source names (a path built at run time may reach it). A changed file outside those that nothing names touches nothing (`README.md`). The video itself, for elements outside every clip, is edited by any change. The rule over-attributes rather than misses: a name that is also a global, a component that reads a context, or a `src/video.tsx` edit (every clip written there is edited) make changes expected, never unexpected.
- **Comparing.** Bytes first: equal PNGs are equal pixels, and each frame is compared as soon as it is captured, with its base frame read from the cache by the same worker, so only changed samples pay for decoding and a probe, and only changed samples' images stay in memory. With `--at`, no more browsers start than frames. Then both are decoded (`differingCells` in `src/checks/png.ts`; zlib on libuv's thread pool) and every 8 × 8 cell holding a pixel more than 2 levels apart (the determinism check's tolerance) is sorted. It is expected when an edited clip shown in either tree has a box touching it (its element's visible box: the canvas, unless the clip's `style` makes it smaller), or when an element of an edited clip in either tree touches it (`Session.probe`; the base's elements cover paint an edit removed); elements outside every clip are the video's, edited by any change. When the video's length or fps changed, every change is expected: any clip can read them through `useReel()`. Otherwise its owner is the clip of the topmost element painting at the cell's centre, else the deepest working clip whose box holds the centre, else the video; and when the base frame does not show that owner at the same local frame (the frame was paired through another clip, as when a clip parallel to a montage runs on while a scene in it got longer), the change cannot be told from the shift and is expected too. An expected cell belongs to the edited element's clip, else to the deepest edited box, else to that owner. Cost: paint outside an element's box (a large shadow, a blur) of a small edited clip over an unedited one can read as unexpected. Both trees are rastered by the same Chromium build with the same flags on one machine. A clip that is not a function of the frame shows as a change; `reel check` names it.
- **Known gaps** (left as they are; the evals decide whether `reel diff` earns more): a file one clip names literally and another reaches through a URL built at run time is attributed to the first only, so the second's change reads as unexpected; a change where only the base painted (an element deleted with its clip) is located at the `<Clip>` line, since base frames keep no source lines; paint outside an element's box (a large shadow) is not measured.
- **Findings.** One sample's cells merge per verdict and owner into one rect; samples merge into spans with `mergeSamples`, per verdict and owner. `clip` is the owner's innermost named clip; `file` and `line` name, through the probe of the sample where the change is largest, the owner's element whose visible box best matches the rect (intersection over union; on a tie the inner one), so a changed title names the title rather than the background, and else the owner's `<Clip>` line. Messages name the edited files the clip shows (`expected_change`) or the clips that were edited (`unexpected_change`). Text output leads with a verdict line: unexpected count, or "only expected changes", or "no changes".
- **Images.** For each finding, `.reel/diff/diff-N.png` (numbered from 1, zero-padded) shows the base frame and the working frame side by side, at most 800 px wide each, at the sample where its change is largest, with the rect outlined; `--json` lists them as `images: { finding, frame, path }[]` (`finding` indexes `findings`). Images are written into a staging directory; then, under `.reel/diff/.lock`, the `diff-*.png` of an earlier run are removed and the new ones renamed into place, so two concurrent runs never leave a mix: the last to publish wins whole.
- **Speed.** Measured in slice R8 on the 16-core machine of the Rendering section at 8 workers, eight 5 s clips at 1920×1080, 30 fps (168 sampled frames), load average 12–14 from other work: cold 4.1–5.1 s (no `.reel/`: both trees' Vite dependency caches built, both trees booted and captured; 4.4 s with the working tree's Vite cache warm), warm 2.1–2.9 s (the working tree only), warm with one clip's title edited 2.7–2.8 s (20 changed samples decoded and probed, one image). The first version measured 5.4 s, 3.3 s and 4.1 s on the same project shape at load 9–14. On the three-clip 320×180 test fixture at 2 workers: cold 1.8 s, warm 0.9 s.

**Rejected:**
- `reel init` running `git init` and committing the scaffold when no repository exists: user decision; `reel` does not touch version control.
- Baselines stored with `reel diff --accept`: extra state the agent must remember to update.
- `git worktree add` for the base tree: registers a worktree in the user's repository, which shows in `git worktree list` and outlives a cache deleted by hand.
- `git archive` for the base tree: honours `export-ignore`, which can drop files the video needs, and runs no checkout filters.
- Installing the base's own dependencies (`npm ci` in the base tree): 0.5 s and more per new base tree with a warm npm cache, the network without one, and a second copy of every dependency per tree. Hard-linking every file of `node_modules/` as other ignored files: tens of thousands of links per tree. A dependency the working tree removed but the base still imports fails the base's boot (exit 2), which names it.
- Pairing frames by the video's frame only: one lengthened clip would mark every later clip as changed.
- The agent names its edit target (`--expect <clip>`): more precise, but needs input on every call.
- Mapping files to clips through the `data-reel-src` of the elements each clip shows (a clip is edited when a file it renders elements from, or one such a file imports, changed): a component that renders no element of its own (`Intro` returning `<Title text="…" />`), and props or context passed from `src/video.tsx`, change what a clip shows without any of its elements naming the changed file, which would be a false `unexpected_change`; and `src/video.tsx`, which imports every scene, would make every clip edited by any change.
- Vite's module graph: it gives import edges, which the lint parsers already give for both trees, and not which files a clip shows; it holds only the working tree's modules that loaded.
- React's component tree (fiber owners) at run time: exact, but read from React's internals.

**Why:**
- User direction: git already records what changed and what the last good state was.

### What the measured checks measure

**Chosen** (slice 5 of the first version and its review, ported in slice R4; `src/checks/text.ts`, `layout.ts`, `contrast.ts`, `timing.ts`). Every sampled frame is probed once (the probe's walk; no second walk), and every rule below reads that probe. A finding names the element's JSX line as `file` and `line` and its innermost named clip as `clip`, the rect of what is wrong, a message with the measured value against the threshold ("font size 16 px on screen, minimum 19.4 px"), and a `fix` naming a concrete change. Elements rendered from one JSX line (the items of a list) keep findings of their own: observations carry an internal place, the line, the innermost clip (named or not) and the element's index among that line's elements in that clip, which merging keys on and the output drops. Counting per clip keeps a place stable when another clip rendered from the same line shows beside it: clips mapped from one JSX line overlap during an `enter`, and counting over the whole frame once split each incoming clip's heading into two brief lines (found by the R7 evals).

**What counts as text.** Ink, not element boxes. The probe records each run of non-space characters of an element's own text nodes, per line: its content area (`Range.getClientRects`, ascent to descent) and its ink, from the font's metrics (canvas `measureText` in the element's font, letter spacing and case, placed on the run's baseline and scaled as the content area is). Every geometry rule measures ink (but `text_overflow` sideways, which measures content areas), so tight leading on display type, where content areas overlap and ink does not, is not overflow or overlap. A *text block* is an element that is not inline-level, with its own text and the text of every inline-level descendant (`display: inline…`, not absolute, fixed or floated). A `display: contents` wrapper has no box: its text belongs to its parent's block. A `<b>` inside a sentence is part of the sentence, and a word split into forty `inline-block` spans for a per-letter entrance is one block, so it neither overlaps itself nor yields forty findings; a `<br>` or a nested block separates words. Text a flex or grid container lays out as items is one block per item. SVG `<text>` is not measured (the probe treats an `<svg>` as one image), and canvas text cannot be: only pixels show it. Pseudo-element text (`::before` content) is not measured.

**Size on screen** is the computed size scaled as the run's content area is on screen: a `scaleY(0.16)`, a perspective that pushes text back, or a title scaled to 0.3 all count, whatever `font-size` says.

**Readable text.** A word counts when its element is `visibility: visible` with composited opacity at least 0.5 and some ink lies on the canvas and inside its clipping ancestors. Text below 0.5 is fading in or out, or a deliberate ghost: no layout or contrast rule judges it.

**Motion.** Brief states are the catalog's persistence; longer entrances are the motion rule. Each candidate finding lists the blocks, images and covers it is about, and each frame records every block's and painting element's state (rounded ink bounds or box, what clipping leaves of it, opacity, size and the `filter`s on it and its ancestors; a wipe moves the clipping edge, so text it reveals is in motion), once per probe for layout and contrast alike: a panel sliding over a title for a second is a transition. Candidates of one finding on consecutive samples form a run. A run is reported (then merged with the catalog's persistence) when at one of its samples all its elements are at rest: their state equals that at a neighbouring sample, or no neighbouring sample shows them. A run whose elements move at every sample is an entrance, exit or other transition, and is reported only when it lasts 1.5 s. So a title sliding in from off-canvas over 1.2 s, scaled up from 0, revealed through a mask or sharpened from `blur(28px)` is not reported; a ticker that sits half off the edge while it scrolls for 2 s is. Text on either side of a transition (`enter`) is not judged for contrast while the transition shows: it changes what lies behind both.

**The layout rules** (geometry only).
- `text_overflow`: text outside the block element's padding box: sideways its content areas (the advance widths layout gives it, beyond 5% of the size: the bounds of rotated text are axis-aligned), so an italic's overhang, ink past the advance, spills out of no box sized to its text; above and below its ink, beyond 0.3 em: descenders and accents hang that far under a line height below 1, while a box too small for its text spills by a line or more. A word inside a displaced inline-level element (an emphasis word at `scale: 1.2`, a badge nudged up with `position: relative`) is not judged: its offset, not layout, places it. A block that an `overflow` or `inset()` clip path cuts (its own, as an ellipsis sets, or an ancestor's) is not judged: the author asked for the cut, and a marquee, a scrolling list or code panel, and a list showing three and a half items are all cut on purpose.
- `out_of_canvas`: text ink, after the clipping that cuts it, by more than a tenth of its height, when some of the block shows: a ticker clipped by a bar inside the canvas is inside it. Images and boxes are not judged: a full-bleed background, a device mockup peeking up from the bottom edge and a shape off a corner are all deliberate bleeds.
- `text_too_small`: the block's smallest size on screen against 0.018 *S* (19.4 px at 1080): code, chart ticks and eyebrow labels are set at 20–24 px.
- `text_overlap`: ink of two different blocks that intersects by a third of the smaller ink height in both directions, and ink of two lines of one block (lines whose content areas start and end a third of a line apart: words of two sizes on one line share a baseline, so their content areas end together) that does. Ink boxes bound words, not glyphs: at `line-height: 0.78` on display type one line's descender boxes reach a sixth of a line into the next line's ascender boxes while no glyph touches, and at 0.53 nearly half a line. A note: a large faint numeral behind a title overlaps on purpose, and only pixels could tell it from a collision. Words of one line touch by design (kerning, per-letter spans) and are not compared. The block that paints later is the subject; the message names the other's line. Each pair is its own finding: a title over one label, then over another, is two short overlaps.
- A text pair, or a text and a cover, from the two sides of a transition (each clip's subtree, by the probe's `clipId`) is not compared while the transition shows.

**Contrast and occlusion** (`text_occluded`, `low_contrast`; pixels). Three images of the region holding every readable word, all at the sample's frame:
- **A**, the frame as shown: the region captured in the forward view;
- **B**, the glyph fills made transparent, shadows and strokes kept: the background behind the glyphs, whatever paints it (gradients, images, video, and a halo or stroke that sets the glyphs off);
- **M**, the glyph mask: every text white with no shadow or stroke, everything else transparent or hidden (backgrounds, borders, shadows, images, filters, blend modes) on black, with opacity, transforms and clipping unchanged. M shows where ink should be, covered or not, at the brightness its opacity gives.

B and M are captured in the worker's *diagnostic view*, a third fresh view seeked to the same frame (`Frame.diagnostic`), never on the forward or alternate view: a page that reacts to its own DOM (a `MutationObserver`) cannot carry the measurement into the sweep's captures, and the determinism pass compares untouched pages. The forced styles go in a stylesheet adopted by the document; each element under the stage with text of its own is then read, and where the author's cascade still wins (an important inline fill, an important declaration in a layer, `background-clip: text`), that element gets an important inline style, in the diagnostic view only. For `background-clip: text`, on the text's element or an ancestor without text of its own, only the layers clipped to the text are dropped, so a `padding-box` layer behind it stays in B; the background colour is dropped too when the last layer, whose clip it takes, is clipped to the text. A block whose fill still does not take is not measured. For M, a background the author's cascade keeps (`background: white !important`) gets an important inline override too, on any element. The inline styles are removed afterwards and each `style` attribute restored, so React's next seek writes to the author's styles; the stylesheet stays adopted (see Speed).
- **Ink** is an M pixel at 60% or more of its word's expected brightness (255 × the element's composited opacity).
- **Occlusion:** a cover candidate is an element painted later (the probe's `z`) with a background or an image, not the word's own element or one of its ancestors (a child of the heading counts), over the word's ink. A word is hidden when a quarter or more of its ink is unchanged between A and B (channel difference < 8) and lies under a cover. An ink pixel where the glyph's fill (the probe's `fill`, times its alpha and opacity) is itself within 8 levels of B is no evidence either way and is not counted: faint text under a transparent overlay is `low_contrast`, not hidden. The topmost cover over a pixel is the one that hides it. So a strip or overlay that touches no ink never counts, a transparent or faint overlay changes with the fill and never hides, and a sticker over a heading does. A *full-frame* cover (its visible box covers 90% of the canvas or more, so a fade inside a camera that zooms out to 0.95 counts, and a curtain waiting off the canvas, clipped away or half slid in does not) hides text on purpose: a fade to black, a curtain, a scrim. It is never reported. Words hidden this way are left out of the contrast verdict, also when a full-frame cover silences their `text_occluded`.
- **Contrast:** each readable word at or above the minimum size is cut into equal cells about one line high; a cell's ratio is the WCAG contrast between the glyph colour in A and the mean colour of B at its ink. An edge pixel of coverage *c* (its M brightness over the word's expected brightness) shows *c* × glyph + (1 − *c*) × B, so the glyph colour is solved from the sums over the cell's ink: Σ(A − (1 − *c*) B) / Σ*c*. Averaging A instead pulled the glyph towards the background: 30 px `#6e6e6e` on white, 5.1:1, measured 4.2:1; solved, within 0.05 of the true ratio. A letter that vanishes into a stripe of its own colour has a ratio near 1; a cell with no ink (wide letter spacing) is skipped. Words under a full-frame cover with a background painted later are not judged, translucent or not (an `<svg>` or `<canvas>` over the frame is a mostly transparent drawing surface and does not count): a dimmed backdrop behind a modal and the tail of a slow fade to black dim text on purpose (an 85% black backdrop gave 1.4:1). A word whose fill alpha (`rgba(…, a)`, or CSS Color 4's `/ a`) times its opacity is below the readable opacity (0.5) is not judged: `color: oklch(1 0 0 / 0.08)` is a watermark as `opacity: 0.08` is. Text with a `text-shadow` or `-webkit-text-stroke` (the probe's `outlined`), or under a `drop-shadow()` filter, is not measured for contrast (occlusion still judges it): B keeps the glow or outline under the glyphs, so a neon glow in the text's own colour measured 1.2:1 and white text outlined in black on white 1.0:1. The block fails when its worst tenth of cells (its worst cell below ten) is below 2:1, where text barely shows; the message reports that cell's ratio. Text below the minimum size is `text_too_small`'s, not contrast's.
- **Settled tone:** contrast is judged where the text's tone holds. An element's tone is its composited opacity and fill; it holds over a run of consecutive samples that show it equal, when the run lasts 0.2 s (below the default spacing of samples) or no sample beside the run shows the element's words. A block's failure at a sample counts when one of the elements whose cells failed holds its tone there. Text fading in or out, or changing colour, is judged once it holds, so its settled colour decides; a blinking cursor beside settled text does not excuse the text. Exact values, not the motion rule's rounded state: a slow fade sampled densely changes too little between samples to tell from rest after rounding. The 0.2 s is for fills, which are 8-bit: a slow colour change sampled densely shows one value on a few samples in a row. Text that never holds (a pulsing opacity, a colour that keeps cycling) is not judged: a missed finding there is cheaper than notes on every fade.
- No verdict is reused because A alone looked the same: that would miss a scene whose hidden layers changed (live text replaced by a pixel-identical still). B and M are reused only under the fuller key in Speed below.

**Timing.**
- `line_too_brief`: each text block's line (its readable text, from the elements with words that show: a span clipped out of sight adds none; all of a block's lines are read together) is followed across samples while it shows readable text that equals the last, contains it, or lies within it once numbers (with their separators: `500` and `2,500`) and a trailing cursor (`|`, `_`, a block from `▏` to `█`, `▮`) are ignored, so a counter, a typewriter with its cursor and a per-letter entrance or exit are each one line. A line shows at least from its first to its last sample and at most on the frames strictly between the samples around those (the video's first and last frames also bound it). It is reported only when even that longest extent is shorter than 0.75 × (0.5 s + 0.3 s per word): no line that might have been long enough is reported. Lines at the edge of a `--range` or `--scene` are not judged, unless that edge is the video's: they may show on beyond it, also in another clip that carries the same text on (with `--scene` the R7 evals saw the scaffold's next clip, fading in over the scene's last frames, reported as brief). A line also continues across a cut when the next sample shows the same text from the same JSX line, where it was, in another clip: clips mapped from one line that repeat a caption hold one line. Inside the checked frames a line is also bounded by the windows of the clips it was seen in, where a carrying cut would have been seen. Each run of one line is its own finding: two captions shown one after the other from one JSX line are judged apart. Words are `Intl.Segmenter` word-like segments plus each emoji: a number with separators is one word, Chinese and Japanese are split by the ICU dictionary, and any text counts at least one. A line of one or two words is not judged: it is read at a glance, and kinetic type flashes single words on purpose ("Fast." for 0.47 s was reported). Nor is a block with any word inside `<pre>` or `<code>`: code on screen is shown, not read token by token (a 24-token snippet asked for 5.8 s), and a sentence around inline code is read at the reader's own pace.
- `dead_stretch`: a run of samples with equal fingerprints (see the determinism check: what a rendered video would show) and no held picture showing (a `<video>` or animated `<img>` with `data-hold` past its end), lasting more than 5 s from its first to its last sample. 5 s, not 3 s: a slide of 15 words needs 5 s of `line_too_brief`'s read time, so a slide held just long enough to read was a dead stretch. Equal samples can hide motion in step with the sampling (a dot pulsing every 0.25 s at 24 fps), so before reporting, the sweep captures the frames a quarter, a third, half, two thirds and three quarters of the way between the run's samples (at most 6 per offset and run, one from each of 6 strata of the run, at a position that varies between strata, through `FrameCheck.refine`) and the run is split wherever one differs. With `--at`, `dead_stretch` is not judged: hand-picked frames say nothing of the frames between them, and only they (and their alternate paths) are extracted from footage. This bounds, it does not prove, stillness: a change only on frames none of these lands on passes unseen (a dot moving on every sixth frame's midpoint at 24 fps, missed by thirds alone, is why the half is checked; a blink every 6 frames at 24 fps, between samples 12 apart, lands in step with the half and on the thirds' resting frames, which is why the quarters are), and the message says the frames checked were still. A frame whose capture fails there ends the run as a held one does, and its failure is reported at its own frame; the sweep's findings stand. A held picture counts while it shows: visible, with a box on the canvas inside its clipping; a hidden or off-canvas one excuses nothing.
- `silent_film` judges the video, so not with `--scene`: a clip's music is usually placed around it. Audio is any `<audio>`, or `<video>` without `muted`, in the tree (`window.__reel.media`).

**Rejected:**
- Element boxes for overlap and safe zones: the centred title in a full-frame grid cell overlaps everything. Content areas (`Range` boxes) instead of ink: tight leading reads as overflow.
- Judging contrast from CSS colours: gradient fills, opacity, blend modes, overlays and images behind the text all need pixels anyway.
- Hiding text on the forward view (the first version's slice 5, at first): writing styles there let a page that observes its DOM change later frames, and a stylesheet loses to important inline styles and `background-clip: text` layers.
- Telling glyphs apart from background by how much hiding changes them (the first version): a letter that vanishes into its background changes nothing and was taken for a gap; the mask shows ink whether it is visible or not.
- `elementsFromPoint` for occlusion: hit testing skips `pointer-events: none`, which overlays use.
- Refining a line's edges with extra seeks: the conservative bound costs nothing and never reports a line that was long enough.
- Rounding the tone as the motion state is rounded: at 30 samples per second every one of 30 fades in a test video was reported, each change too small to survive the rounding.

**Why (camera and fade, 2026-12-07):** an agent reported about ten `outside_safe_zone` warnings on every run from a slow push-in to 1.03 that carried labels 2–3 px past the zone, and `low_contrast` of 4.4–4.5:1 on accent text while it faded in, whose settled contrast passed; it learned to ignore warnings. The two test cases in `test/check-cases.test.ts` reproduce both at 1920×1080: before, a push to 1.03 then held gave 4 findings (two pushed labels, one placed outside, one pushed to 1.2); after, the last two. A 4 s linear fade of a passing and a failing grey gave 2 findings (the passing one over f60–112); after, the failing one at its settled frames. A grey that changes from `#606060` to a passing `#8a8a8a` over 4 s was reported at 30 samples per second while exact equality with one neighbour counted as holding; the 0.2 s run fixed it. All the same at 4 and 30 samples per second.

**Why (false positives on ordinary designs, 2026-12-08):** a false positive that sends an agent to work around reel costs more than a missed bug, which the agent's own look at the frames can still catch. An audit ran `reel check` on ordinary designs at 1920×1080 and every case below fired before this change and passes after it (`test/fixtures/checks/text_overflow`, `out_of_canvas`, `text_overlap`, `text_too_small` hold one each):
- `text_overflow` (an error) fired on an auto-width italic serif heading by 13.7 px, the overhang `data-fit` cannot remove, and on a marquee and an ellipsis that an `overflow: hidden` cuts. Sideways it now measures content areas, a block a clip cuts is not judged, and neither is text in a displaced inline span (a word scaled up for emphasis, a badge nudged up with `position: relative`), which its offset places, not layout.
- `clipped_by_ancestor` is removed. `overflow: hidden` and a clip path are the author asking for a cut: it fired on a scrolling code panel, a marquee and a list that shows three and a half items, and no rule tells those from a card too small for its text.
- `out_of_canvas` compared unclipped ink with the canvas, so a marquee clipped inside a centred bar fired; it now measures ink after clipping. Images are no longer judged: a device mockup peeking up from the bottom edge fired, and a shape off a corner is as often deliberate as a logo is not.
- `outside_safe_zone` is removed. The 80% text zone is an overscan rule digital video does not have, and 90% title-safe still fired on a header set 64 px from the left edge, a common margin (title-safe is 96 px at 1920 wide); the image margin fired on corner logos and watermarks. Text actually cut by an edge is `out_of_canvas`. Its camera-carry rule, the probe's `layer` and its `check-cases` test went with it.
- `text_too_small` at 0.026 *S* (28 px at 1080) fired on 18–24 px code, chart ticks and eyebrow labels; 0.018 *S* keeps text a viewer can read on a phone. `data-fit` shares the floor.
- `text_overlap` fired, as an error, on a faint large numeral behind a title and on display type at `line-height: 0.78`, whose word boxes meet while no glyph does. It is a warning, its same-block fix names `data-allow-overlap`, and boxes must share a third of the smaller height.
- `data-allow-overflow` silenced four codes, so marking a header for its safe-zone warning hid real overflow inside it. It now silences `text_overflow` and `out_of_canvas`, one intent: text meant to run past its box or off the frame.

**Why (false positives, 2026-12-08):** a finding that sends an agent to hack around reel costs more than a missed defect. An audit ran `reel check` on ordinary designs and found warnings and errors that pushed agents away from normal design; each is a case in the fixtures of its code:
- `low_contrast` held text to WCAG AA (4.5:1, 3:1 when large). Muted secondary text, such as an inactive step in `#9ca3af` on white (2.5:1), is ordinary in video, and agents dodged the warning by setting such text to opacity 0.49, under the readable opacity. The floor is now 2:1, where text barely shows; white text over a light photo still fails.
- `text_occluded` was an error for a fade to black over the whole frame, held 1 s at a video's end. A cover over the whole canvas is now never reported, and the code is a warning: a panel or modal over text is often meant, and `data-allow-overlap` on the cover says so.
- `mostly_still` is removed: a narrated explainer rests on slides by design, it had no opt-out, and its fix asked for a drift on every scene, which adds compositor noise that `nondeterministic_frame` reports. `dead_stretch` still reports a still stretch, and `data-hold` excuses one that is meant; its fix now names `data-hold` instead of asking for a drift.
- `first_frame_empty` is removed: its fix asked agents to drop a fade-in from black, a normal opening, and platforms pick their own thumbnail.
- `line_too_brief` counted each token of a code block as a word to read, and reported one-word kinetic type.

**Speed.** A, B and M are captures clipped to the region. The diagnostic view is one per worker, opened with its first chunk, beside the chunk's other views, and kept for all its chunks (it takes no part in the determinism comparison), and closed when the sweep ends. It keeps the forced stylesheet of the last mode it drew between samples, and the sweep seeks it beside the forward view's work with that sheet on: each sample captures that mode first, then the other, so the view draws two frames a sample. Restoring the page after M and seeking it bare drew two more; on a page of full-frame gradients that was half the check's cost. The sheets change paint only, never layout, so a seek under them lays out as the author's page does. B and M (their pixels, and which text would not take the forced fill) are reused from the worker's previous sample when the region, A's pixels in it and the probe's record of every element reaching into it (place, box, opacity, paint order, paint, visibility, filters, glyph ink) are all unchanged: what B and M show is a function of those, and paint the probe cannot see (a video frame, canvas pixels) shows in A. A still that replaces live text is a new element and changes the key; a new scene captures B and M beside A. A frame without readable text measures nothing and captures nothing extra. The probe reaches Node as one JSON string.

Opening the diagnostic view beside the chunk's two views, rather than on first use, was measured in slice R4: under 0.1 s off the scaffold's 2.2–2.4 s, within the noise, and a third page load for a video without text, so it opened on first use. On first use the page load ran in series with the first sample's contrast check, on the critical path of every worker; beside the others it costs, for a video without text, a page load and a seek a sample, and nearly every video has text, so since 2026-12-08 it opens with the worker's first chunk (measured with the other changes of that day; see Budgets). A view that fails is opened again on the next use.

### Finding catalog

**Chosen:** the codes below. Persistences are seconds, converted to frames with the fps; spans are reported in frames. Codes of the first version that named its module format, GSAP, `expect` or the recorded version are gone. Thresholds scale with the frame's short side *S* (1080 at 1920×1080). "Persist" is the minimum span a sampled finding must last to be reported.

**Sampling** (`src/checks/sample.ts`): 2 samples per second, or every frame below 2 fps (frame ⌊*k* · fps / 2⌋ from the checked frames' first), plus the first, middle and last frame of the checked frames and of each clip on screen. A clip's frames are its window cut by its ancestors' and the video's. `--samples <per-second>` and `--at` override; the determinism check runs on each chunk's first sample (see Checks: Only each chunk's first sample is compared). `--samples` must be more than 0 and at most the fps (every frame), so the grid's cost is bounded by the frames in the range. `--range a-b` keeps the grid (rate and clip frames) to frames *a* to *b* inclusive and adds frame *a*. `--at` gives exactly those frames and cannot be combined with `--samples` or `--range` (exit 2). With `--scene`, only the clip's frames are sampled and every frame number, in spans and in `sampled`, is local to it. A seek that throws is a `runtime_error` at that sample, and the other samples are still checked.

**Why 2 a second (2026-12-08):** `reel check` was the slowest step of an agent's loop, and every sample costs the same page work whatever it finds. Halving the rate halves the sweep; a finding that lasts half a second is still seen at least once. What it gives up: a layout finding that persists 0.2 s (`text_overflow` and others) is now seen only when it lasts about 0.5 s or falls on a sample; `line_too_brief` bounds a line's time on screen more loosely (a line seen at one sample lasts at most 0.9 s at 10 fps, not 0.4 s); `mostly_still` counts each sample interval as one unit, so its share is coarser; and motion repeating at half the sampling period needed the quarter points of `dead_stretch` and `mostly_still`. A fixture that flashes at 5 fps now pins `--samples 4`, since at 2 a second it shows on no sample. Every finding fixture still yields its code. `--samples 4` restores the old density.

**The sweep is the interface for measured checks** (`src/checks/check.ts`; layout, contrast and timing are `FrameCheck`s over one pass of the frames):

```ts
type FrameCheck<D> = {
  name: string;
  // On the worker, once per sampled frame, while the forward view shows it.
  frame?(frame: Frame): Promise<{ observations?: Observation[]; data?: D }>;
  // After the sweep: more frames to capture before `sequence` (dead stretches look between samples).
  refine?(frames: { frame: number; hash: string; data?: D }[]): number[];
  // After the sweep, once, over every sampled frame in order, with the hashes of `refine`'s frames.
  sequence?(frames: { frame: number; hash: string; data?: D }[], extra: { frame: number; hash: string }[]): Observation[];
};
type Frame = {
  frame: number;                        // the video's frame
  view: View;                           // the forward view; checks only read it, and capture what they measure
  probe(): Promise<ProbedElement[]>;    // src/runtime/probe.ts, walked once per frame however many checks ask
  diagnostic(): Promise<View>;          // the worker's third view, seeked to the frame, for measurements that change the page; the check leaves it ready to seek
  worker: object;                       // for what a check keeps between one worker's frames
  signal: AbortSignal;
};
type View = {                           // src/browser/session.ts, from Session.open()
  seek(frame: number | number[]): Promise<void>;  // a run of frames in one call to the page, which draws the last
  screenshot(shot?: { format?: "png" | "jpeg"; clip?: Rect }): Promise<Buffer>;  // the page as it is now, no seek
  probe(): Promise<ProbedElement[]>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
  close(): Promise<void>;
};
```

`hash` is the SHA-1 of the forward view's fingerprint (a JPEG at quality 90, see the determinism check): equal hashes are equal frames as a render would encode them. A check whose `frame` or `sequence` throws is a `runtime_error` naming the check, at that time, and the other checks and samples go on. Observations merge into spans with `mergeSamples`; the catalog's persistence applies.

| Code | Source | Severity | Rule | Persist |
|---|---|---|---|---|
| `nondeterministic_api` | lint | error | `Date.now`, `new Date()`, `Date()`, `performance.now`, `Math.random` (use `random(seed)`) | – |
| `timer_or_raf` | lint | error | `setTimeout`, `setInterval`, `requestAnimationFrame` | – |
| `css_transition` | lint | error | a CSS transition with a duration or delay, in a stylesheet, an inline `style` or an `el.style` write | – |
| `media_playback_call` | lint | error | `autoPlay` on a `<video>` or `<audio>`; `.play()`, `.pause()`, `currentTime` writes on a media element | – |
| `external_url` | lint | error | `http(s):` or `//` in an import, a JSX `src`, `poster` or loading `href`, `url()`, `@import`, `image-set()` | – |
| `type_error` | types | error | a TypeScript diagnostic in the project | – |
| `timeline_invalid` | runtime | error | a `Clip`, `Montage` or `Reel` whose placement cannot be used, see Authoring model: Lengths are derived where they can be; or a `<video>` or `<audio>` that cannot be placed: a `#t=` fragment that is not a time range, a `data-volume` that is neither a gain from 0 to 1000 nor `frame:gain` points with rising whole frames, a `data-loudness` that is not a number above −70 and at most 0, `loop` on a `<video>`, a `data-speed` that is not a number from 0.001 to 1000 or `fit`, `fit` without a `#t=` end, `<source>` children without `src`; or a `cue()` of a phrase its line does not say (see Audio: Scenes timed by their lines) | – |
| `timeline_cut` | runtime | note | a clip, or a `<Reel>` with explicit `frames`, ends before a clip or montage inside it does | – |
| `media_added_late` | runtime | error | a `<video>` or `<audio>` that was not in the tree at boot, whose `src`, `muted`, `data-volume`, `data-loudness`, `data-speed`, `loop` or (on a `<video>`) `data-hold` changed since, or that left the tree; see Authoring model: Clips stay mounted | – |
| `missing_file` | lint, runtime | error | a referenced project path does not exist; at runtime an image, video or audio file the page or the mix cannot find (reported once when lint names it: at the same line, or, for an image a stylesheet names, which the page reports without a line and under the importing sheet when Vite inlined an `@import`, in the same sheet, by the URL as the page resolved it: Vite leaves a URL that names no file as written; a URL alone cannot tell two sheets' declarations apart) | – |
| `font_not_declared` | lint | note | `font-family` with no `@font-face` and not a generic family | – |
| `runtime_error` | runtime | error | uncaught exception or rejected promise in the page | – |
| `media_ends_early` | runtime | note | a `<video>`'s picture runs out by the start of its clip's last frame, without `data-hold`; see Media: Footage timing | – |
| `transition_same_footage` | runtime | note | a clip enters with a transition while it and the clip before it show a picture of the same video file on the same frames; see Media: Footage timing | – |
| `media_unreadable` | runtime | error | an image, video or audio file exists but does not decode, an audio stream has no samples, a video ends before a frame it must show, a `<video>` without `muted` has no sound, or a `<video>` or `<audio>` whose `src` is a `data:` or `blob:` URL (a `?inline` import), which FFmpeg cannot read | – |
| `animated_image` | runtime | error | an animated SVG, or a GIF, APNG, animated WebP or AVIF of more than one frame in a stylesheet or an SVG `<image>`, would play on the browser's clock; in an `<img>` reel steps it by the frame (see Media: Animated images) | – |
| `image_external_resource` | runtime | error | an SVG shown as an image references another file, which browsers never load for it | – |
| `network_request_blocked` | runtime | error | see Rendering: Only the project and the runtime are reachable | – |
| `nondeterministic_frame` | determinism | error | two seek paths to a frame give different pixels, still after two animation frames | – |
| `text_overflow` | layout | note | a text block's content areas run past its own padding box sideways, or its ink beyond 0.3 em above or below; a block a clip cuts is not judged | 0.2 s |
| `text_overlap` | layout | note | ink of two different text blocks, or of two lines of one block, intersects by a third of its height or more | 0.5 s |
| `text_occluded` | contrast | note | an element painted later, and not spanning the whole canvas, hides a quarter or more of a word's ink (a glyph mask and pixels confirm) | 0.5 s |
| `out_of_canvas` | layout | note | text partly outside the canvas, after the clipping that cuts it | 0.5 s |
| `text_too_small` | layout | note | font size on screen (after transforms) < 0.018 *S* | – |
| `low_contrast` | contrast | note | WCAG ratio < 2 between the glyphs as shown and the background measured from a capture with the text hidden | 0.5 s |
| `line_too_brief` | timing | note | text of three or more words, holding no code, readable < 0.75 × (0.5 s + 0.3 s per word), even at the longest the samples allow | – |
| `dead_stretch` | timing | note | no pixel change for > 5 s, also between samples, except while a held `<video>` or animated `<img>` picture shows | – |
| `silent_film` | timing | note | the video is longer than 15 s with no `<audio>` and no unmuted `<video>` (not judged with `--scene`) | – |
| `unexpected_change` / `expected_change` | diff | note | see Checks: `reel diff` compares against a git revision | – |
| `diff_needs_git` | diff | error | not in a git repository | – |
| `voice_buried` | audio | note | a voice leads the other tracks by under 6 dB while it speaks, over 0.5 s; see Audio: Ears for the mix | – |
| `mix_overload` | audio | note | the summed tracks peak more than 3 dB over the limiter's ceiling | – |
| `word_timestamps_unavailable` | audio | note | `whisper-cli` neither on `PATH` nor in the whisper home, or no model (`--model`, `REEL_WHISPER_MODEL`, the whisper home's `model.bin`); the fix points at the skill's install script | – |

Text on the two sides of a transition (`enter`) is not compared for `text_overlap` or `text_occluded` while the transition shows; a transition is meant to show both.

Notes have no opt-out: a deliberate design is kept as it is and the note read again. `dead_stretch` skips the frames a `<video>` or animated `<img>` holds its last picture with `data-hold`, which the author asked for.

The measured codes are decided as described in What the measured checks measure.

**Rejected:** leaving codes and thresholds to the implementer: the catalog is the agent's whole vocabulary and must be stable.

**Why:**
- Thresholds follow WCAG AA and the read-time rule in Project lifecycle: Instructions teach only verifiable rules.
- Static rules stay few; the determinism check covers the rest.

## Agent surface

The agent works through a CLI and reads instructions from files. Nothing is installed into the agent, and `reel` never runs an agent.

### CLI with JSON output

**Chosen:** a `reel` CLI. Every command supports `--json`; every finding carries a `fix` where one applies. Six commands make up the loop (`init`, `check`, `frames`, `inspect`, `preview`, `render`); `audio`, `doctor` and `diff` are named only in the topics that need them.

**Rejected:**
- An MCP server, alone or alongside the CLI: the CLI works with every agent and in scripts with no setup.
- Separate `lint` and `check`, `add`, `guide`, `watch`, `snapshot`: each was a choice the agent had to make or a step it had to run. `check` includes lint; a new scene is a file and one JSX line; topics are files; `frames` is the one way to see pictures.

### The loop is write, check, look

**Chosen:** the skill prescribes:

1. Write or edit the components.
2. `reel check` until no error is left; read each note, change what it describes only where the design was not meant, and keep the rest, saying why.
3. `reel frames` and look at the sheet, and `reel frames --scene <name> --at` at chosen frames of one scene; for motion, which stills hide, `reel inspect --range` of the changed scene, and for sound `reel audio`. The agent cannot watch a video, so it reviews with what it can read; a draft render is for the user.
4. The full `reel render` only when the user asks for the file.

If the user wants to watch, the agent starts `reel preview` in the background and passes on the URL.

The overview's frames (0.5 s in, the middle, 0.5 s before the end) can miss an entrance or the settled state. In the 20 s session of "Where a full render's time goes", the agent called picking frame numbers its biggest friction and asked for a sheet of a scene at local frames it names: that was `reel frames --scene <name> --at`, which neither text named. Both now do, with frames counted from the clip's start, as the agent's code counts them.

**Rejected:** the first version's loop (lint, check, inspect at chosen times, review sheets, diff, a fresh-eyes review by a subagent repeated until it finds nothing): thorough, but many tool calls, images and a subagent per round for every change.

**Why:**
- User requirement: fast iteration; the agent should finish most tasks in one pass.

### No review unless the user asks

**Chosen:** `reel` prescribes no self-review and no reviewer subagent. The skill has a `review` topic, the reviewer brief, which the agent reads only when the user asks for a review. The brief asks for one line per problem, `P0 · f126 · <clip> · <problem> → <exact change>`, ranked P0 (breaks the video), P1 (weakens it), P2 (polish).

**Rejected:** review as a default step before rendering: user decision. A user who wants a review tells their agent.

### Eyes: one sheet of labelled frames, and a frame as text

**Chosen:**
- `reel frames` writes contact sheets: PNGs of several frames, each tile labelled with its frame, its time and every named clip showing (`f45 · 1.50s · intro · bars` inside a transition). With no flag it is an overview: every named clip early, at its middle and late. `--at 0,45,90` shows those frames (a single frame is written at full size); `--range 30-60` shows `--count` frames evenly spread over *a* to *b*, both included (default 8; at most every frame of the range), for looking at a motion; `--at` and `--range` together show both; `--cuts` adds a strip across every cut to whichever of these runs; `--scene <name>` limits any of these to one clip, with frame numbers local to it. `--at 45 --crop 200,100,1000,800` writes only that region of each frame, enlarged; see Crops below.
- `reel frames <file>` looks at a source file instead of the video: footage the agent is about to place. See Footage below.
- `reel inspect --at <frame>` prints the frame as text: one row per visible element with its clip, source line, tag, box, opacity, paint order and text. It is cheaper and more exact than an image for positions, overlaps and wording.
- `reel inspect --range <a-b>` prints motion as text: per element, where it shows, each move with its frames and the values at its start, middle and end, and where it leaves; frames between lines hold still. An entrance, a collision or the timing of a stagger is read in a few hundred tokens instead of a sheet per question. `--clip <name>` and `--source <file[:line]>` narrow either form to the elements of one clip or of one file or JSX line. See Interfaces: `MotionDump`.

**Which frames** (`src/frames/pick.ts`). The overview takes three frames of each named clip in the scope (the video, or the `--scene` clip and the named clips inside it) and of the scope itself: early (0.5 s in, at most a quarter of its length, so an entrance has mostly played), the middle, and as far before its end as early is after its start. A frame on which a named clip inside the one it was taken for shows is left to that inner clip, so frames are not repeated; a video with no named clip gets its own three. A cut is any frame strictly inside the scope where a clip that shows on some frame, named or not, starts or ends, so a transition usually yields two (its first frame and the outgoing clip's end); a boundary on the scope's first or last frame is not a cut. Its strip is five frames: 0.2 s before, the frame before, the cut (outlined), the frame after, 0.2 s after, kept to the scope; its heading names the named clips ending and starting there (`cut at f45 · 1.50s · starts bars`).

**Sheets** (`src/frames/sheets.ts`). Vision models shrink large images, so a sheet stays within 1.8 megapixels for any frame shape, and more frames get more sheets, never smaller tiles. Tiles are captured as JPEG (see Rendering: Capture JPEG through CDP); a single frame written at full size is a PNG, and a cut strip that shows that frame reuses it. Overview, `--at` and `--range` tiles are captured at an area of 800×450 (never above full size) in the squarest grid of up to 8×8 that fits; cut strips at 320×180, one row of five per cut. A label or heading gets two lines, or as many as it needs, breaking at any character, and the budget counts them; a portrait frame's narrow tiles take long clip names that way. A frame on both kinds is captured once, at the larger size. A frame shape so extreme that one strip of five exceeds the budget (4000×10) still gets one strip per sheet. Files are `frame-<n>.png` (`frame-<scene>-<n>.png` with `--scene`), `sheet-<i>.png` and `cuts-<i>.png`; each run removes the `sheet-*` and `cuts-*` files of the run before, so the directory never mixes two looks, and publishes its files only once all were written: a failed move takes back the files moved before it and restores the earlier sheets. The phone-sized sheet of the first version is dropped with the review step it served.

**Crops** (`src/frames/crop.ts`). A whole 1920×1080 frame, shrunk by a vision model, still loses a 16 px caption or one chart label, and a sheet's tiles are smaller still. `--crop x,y,w,h` with `--at` writes each listed frame's region as its own PNG, never a sheet: it is for reading. Its numbers are video pixels, the space of a finding's `rect`, so a finding's rect goes straight in; they are whole numbers, `w` and `h` at least 1, and `--crop -10,0,…` is taken as a value, as `--at -1` is. A region that reaches past the canvas is clamped to the part on it, since a finding's rect on an element partly off the frame still names what shows; one with no pixel on the canvas exits 2, as do `--crop` without `--at`, with `--range` or `--cuts`, and on `reel frames <file>`. The region is captured directly, `Page.captureScreenshot` with a `clip` at a scale, so Chromium rasters it at that density instead of enlarging a full frame's pixels. The scale is the largest up to 4 that keeps the image within the sheets' 1.8 megapixels: `√(1 800 000 / (w·h))`, at most 4. Four turns a 16 px caption into 64 px; more adds pixels, not legibility. A region above the budget is captured smaller, as a tile would be (a whole 1920×1080 frame at 0.93). The file carries frame and region, `crop-<n>-<x>-<y>-<w>x<h>.png` (`crop-<scene>-<n>-…` with `--scene`), after clamping: it never shares a name with `frame-<n>.png` or another crop, so, as with `frame-<n>.png`, a later run leaves it in place; the run publishes as any other and removes the sheets of the run before. The JSON names the region shown and its scale in `crop`, so a point in the image maps back to video pixels. Cost (16-core machine at load 12; 1920×1080 `moving-text` fixture; median of 9 warm runs): `--at 30` 0.86–0.92 s, `--at 30 --crop 440,491,200,92` 0.91 s, `--crop 100,100,1000,800` 0.90 s: the crop costs nothing measurable.

**Workers.** `--at` and `--range` start one browser per frame asked for, up to `--workers`, an estimate made before duplicates and negative frames are resolved; a range with one end counted from the end counts as one frame, and once the video is planned the pool grows to the captures. When the work is known only from the booted video (the overview, `--cuts`), three browsers boot (every overview has at least three frames), plan the frames and start capturing while the pool grows to one browser per capture, up to `--workers`: a short video does not start eight browsers for three frames. Measured against starting all of them at once: equal on six clips (1.15 s), 0.92 s against 1.05 s for the overview of one clip.

**Cost** (slice R3; 16-core machine, load under 4; a 1920×1080, 30 fps project of six named clips joined by `fade`; median of 7 warm runs, wall time of the CLI, against `main` run back to back): `reel frames --at 0` 0.74 s (0.72 s on `main`); `--at` six frames 1.01 s (1.08 s); the overview, 18 frames on 3 sheets, 1.15 s; the overview with `--cuts`, 58 frames on 9 sheets, 1.38 s; `reel inspect --at 100` 0.70 s, and 0.81 s on a frame of a thousand spans. One 90-frame clip: the overview 0.92 s, `--at 0 --cuts` 0.75 s. The frame choice indexes the clips once: an overview and the cuts of a sequence of 2,000 named clips take 12 ms.

**Footage** (`src/frames/footage.ts`, `src/frames/changes.ts`). `reel frames <file>` works in a project or outside one, and needs no video. Its times are seconds in the file, the unit of `#t=`: `--at 6.2,7` and `--range 4-8 --count n` (`--cuts` and `--scene` do not apply). Each tile shows the source frame showing at its time, labelled with the time that frame starts, rounded up to the millisecond (`6.234s`), or finer where frames lie closer, so the number copied into `#t=` or `--at` names that frame and not a neighbour, and carries a grid in the source's own pixels, the numbers `zoom` takes: lines every 50, 100, 200, 250, 500 or 1000 px, the smallest step at least 60 px apart on the tile, each a 1 px magenta core on a 3 px dark casing, so one of the two contrasts with any picture, on whole pixels so it stays sharp, and labelled along the top and left edges by white numbers on dark chips centred on their line. Only those two edges carry labels: every line runs unbroken to its number, and the bottom edge is where captions and lower thirds sit. Without `--at` or `--range` the sheet shows the first frame, the frame after each change (the picture once it settled), and the last, filled with evenly spread frames to at least six. Files are `footage-<i>.png`, or `footage-<t>s.png` for one time at full size; a run writes them beside their names first, then replaces the files of those two patterns from the run before, and leaves the video's sheets alone. `--range` shows at most as many frames as the file has; frames that share a timestamp count once, and one is extracted by its position after the shared time, as extraction does. `--workers` is a usage error: no browser captures footage.

Changes are found only for the overview, since they decode the whole file: in one FFmpeg pass that decodes the file at most 480 px wide, in grey, every frame (`-fps_mode passthrough`, so frame *i* has the probed time *i*, as in extraction). A pixel changes when it differs from the previous frame by more than 16 levels; changed frames whose times are less than 0.25 s apart merge into one change `{ t0, t1, box }`, from the time of its first changed frame to the time of the frame after its last, from which the picture is still: a `#t=` end or hold at `t1` shows the settled picture. `box` bounds every changed pixel, in source pixels, each edge scaled on its own axis and rounded outwards. Times in the JSON are rounded up to the millisecond like the labels. A change shorter than 0.1 s over less than 0.1% of the frame (a blinking caret) is dropped. Tiles are extracted with the same accurate seek as Media's extraction, in parallel, at tile size, and the sheet is drawn in a Chromium of its own, so no project is needed.

Measured on a 16-core machine at load 20–30 (best of 5): a 12 s 1920×1080 recording takes 1.67 s for the overview (decoding for changes included) and 1.05 s for `--at`; the same recording at 3840×2160 takes 4.1 s for the overview.

**Rejected:** single stills only: several frames in one image cost one image's tokens and show motion and consistency at a glance.

**Why:**
- User requirement: no forced review, but inspection must be easy.

### Assets come from named sources, through skill topics

**Chosen:** unchanged from the first version, except that each guide is a topic file of the skill instead of `reel guide <topic>` output: the agent fetches the few assets a video needs itself, only from the sources its topic names, and records each in `public/CREDITS.md`.

| Kind | Source | Topic |
|---|---|---|
| Sound effects | Openverse audio search, anonymous, CC0 and CC BY only, licence re-checked per result | `sound-effects` |
| Voiceover | Kokoro-82M run locally by sherpa-onnx v1.13.8; Gemini TTS, then OpenAI TTS, when the user has a key | `voiceover` |
| Icons | Lucide only, inlined as SVG | `icons` |
| Fonts | Inter, Source Serif 4, JetBrains Mono (SIL OFL 1.1), variable files pinned to a release | `fonts` |
| Images, footage, music | only what the user provides; never downloaded or generated | – |

The reasons, the pinned sherpa-onnx version and the rejected alternatives stand as decided for the first version (`templates/guides/` in git history).

### `reel preview` is a viewer for the user

**Chosen:** `reel preview [--video <name>] [--port <n>]` serves the read-only viewer at a local URL (printed on start; `--json` prints `{ "viewer": "<url>" }` on one line) and runs until interrupted. It shows the video live with a transport, scrubber and timeline; the timeline's blocks are the named clips. A save updates the page through the bundler's hot module replacement, keeping the current frame. The findings panel shows `.reel/findings.json`, which every `reel check` writes; the viewer reloads it when it changes. Clicking a finding seeks to its first frame and outlines the element by its `data-reel-src` and `rect`. The user comments on elements of a paused frame; the open comments are in `.reel/comments.md` for the agent (see Review comments). The user starts it, or the agent starts it in the background and passes on the URL.

**Rejected:**
- Checking on every save inside the preview (see Scope).
- An editor or agent tools in the viewer: user decision; a quick preview only.
- `reel watch` of the first version, which served the viewer beside the checks it ran on every save.
- The first version's module picker, which previewed one module alone: a clip is not a page of its own, and the timeline and `--scene` already single one out.

**Why:**
- The viewer and the checks are decoupled: the agent's loop needs no running process, and the user sees the agent's latest findings anyway.
- User requirement: feedback without waiting for a render speeds up iteration.

### The viewer's server

**Chosen:** the server every command uses (`src/browser/server.ts`, with Vite in middleware mode), started with the viewer's routes (`src/preview/viewer.ts`). It serves the viewer at `/__reel/viewer/` (`/` redirects there) and its bundle, the page the video runs in at `/__reel/page`, the project through Vite, the review comments' endpoint (`/__reel/comments`), and two WebSockets: Vite's own for hot updates (at `/`) and the viewer's (`/__reel/socket`), on which the server pushes the findings file, the review comments, the modules that do not compile now, and a note of every file the watcher sees change. The preview launches no browser: the video runs in the user's.

Security, since the server runs as long as the user leaves it (rules of the first version's slice 8, kept):
- Loopback only, on a port derived from the project's path (a free one when that is taken) unless `--port` names one, and only requests addressed to the server by its own `Host` (see Rendering: Only the project and the runtime are reachable).
- Every WebSocket upgrade, Vite's included, must carry the server's own `Host` and `Origin`, or the socket is destroyed before Vite sees it: a page on another site may open a WebSocket to localhost, and browsers send no preflight for it. Vite takes its upgrades from a stand-in for the HTTP server that the server feeds only vetted ones; Vite's own token check stays behind it.
- The draft-render endpoint takes only a `POST` of JSON from the server's own `Origin`. One render at a time: the slot is taken before anything is awaited and freed only when its own render ends; a second request gets `409` with `busy`, which the viewer shows. It runs the built CLI as `reel render --draft` in the project without a shell, into a fresh directory (`mkdtemp`) inside `.reel/cache/drafts/`, every component of which must be a real directory, not a link, and publishes the MP4 as `.reel/cache/drafts/draft.mp4` by rename (a second draft replaces the bytes a first one's player, in another tab, may still read by range: one draft at a time is what the viewer shows); the server sends it at `/__reel/draft.mp4`, with byte ranges for the player's seeks, opened without following a link. Nothing else runs.
- The live page is served with a content security policy that allows only its own origin (its WebSocket included), `data:` and `blob:`, inline styles and `eval`, as capture allows: the user's browser has no proxy that blocks the network, as capture's Chromium has. It may be framed only by its own origin, the viewer by nothing (`frame-ancestors`): a page on another site could frame the viewer and steer a click onto Draft render, whose request would then carry the viewer's own `Origin`.
- Vite's CORS is off, so no other origin (another port of localhost included) may read the project, and its editor launcher (`/__open-in-editor`) is removed from its middleware in every command: it takes a file from its query, past containment, and starts a program, and a request from another site needs no answer to set it off.
- A video's findings and comments files (`.reel/findings.json` and `.reel/comments.json`, or `findings-<name>.json` and `comments-<name>.json`) are read only as plain files in a real `.reel/` directory of the project; a link in either place is not followed. A draft render names its video in the request's `video` query parameter, which must be a valid name; it runs as `reel render --draft --video <name>`.
- The comments' endpoint takes only a `POST` of JSON from the server's own `Origin`, up to a megabyte (a longer body is read to its end and refused), and a well-formed change for its own project and a valid video name; it writes only that video's comments files (`.reel/comments.json` and `.md`, or `comments-<name>.*`), each through a new file of its own renamed over it. `reel comments` refuses a `.reel/` that is a link, as the server does.
- **Trust.** The viewer runs the project's code with the viewer's own authority: the page can reach the viewer's document and its endpoints. That is deliberate. The project is the user's own code, written by their own agent on their own machine, and the viewer's origin can do nothing more than read the project, render a draft of it and write its review comments (`.reel/comments.json` and `.reel/comments.md`), which that code's author can already do from the shell; a second origin would put every seek behind an asynchronous message. The server's protections are against other websites and other hosts, not against the project, and no endpoint of the viewer's origin may do more than read, render or write review comments inside the project.
- Path containment is the server's, unchanged.

Signals: SIGINT, SIGTERM and SIGHUP close the sockets (an open viewer's included), the watchers, Vite and a draft render, one still setting up included, and the command exits 0. Its one line of output is written at start, so a reader that goes away later is not noticed.

### Viewer features

**Chosen:**
- Play/pause, scrubber, frame-step with ←/→, a "frame-exact" toggle.
- Timeline with a block per named clip.
- Findings panel; clicking a finding seeks to its first frame and outlines the element.
- Updates on save, keeping the current frame.
- Review comments on elements of a paused frame, written to `.reel/comments.md` for the agent (see Review comments).
- Audio: `<audio>`, and `<video>` without `muted`, play in sync with playback and resync on every scrub.
- Draft render: plays `reel render --draft` of the video over the stage, for videos too heavy to play live.
- Rate menu: plays and draft-renders at the video's fps, 30 or 60, to compare smoothness.
- Video menu, in a project of several videos: switches the video shown.

**Rejected:** a bare player without findings or comments: the user's feedback would be less precise than the agent's own checks.

How they work (`src/viewer/`, slice R6):
- **Transport.** Playback runs to the end of the last frame's duration, so its sound plays out. Space plays and pauses; ←/→ step one frame, with Shift one second; Home and End. The timeline under the stage is the scrubber: dragging anywhere on it seeks to the frame under the pointer. It shows a ruler with a mark per finding that has frames, and a block per named clip over the frames it shows (its window, cut by its ancestors'), one row per depth among named clips. Paused, the viewer always shows a whole frame, the one the render encodes. The frame is kept in the URL's fragment (`#f=…`), so a reload comes back to it. A background tab gets no animation frames, so the transport pauses when the page is hidden; the sound would otherwise play on past its cuts.
- **Findings** are the latest findings file of the video shown (`src/preview/viewer.ts` watches `.reel/`, since `reel check` replaces the file by rename), and what the viewer itself sees: a video that does not boot, a module that does not compile, a page error, a seek that throws, a request the policy blocked, and the page's own findings (`timeline_cut`, a medium it cannot place), and `media_unreadable` for a `<video>` or a soundtrack file the browser cannot load or decode. A check run with `--scene` records the clip in the file (`scene`), and its frames move by that clip's start. Clicking a finding seeks to its first frame and outlines, in the video's own document, the shown elements whose `data-reel-src` is the finding's file and line; of several (a list), the one whose box overlaps `rect` most; with none shown, `rect` itself. Outlines follow the element on every seek.
- **Audio** plays in the viewer's own document, from one element per track, placed by `audioTracks` (`src/media/clips.ts`) exactly as the render's mix places it; each is started at its point and corrected when it drifts more than 80 ms from the transport, so a scrub resyncs it. Its volume is the track's gain at the transport's time (`gainAt`), set on every tick, and a loop plays the source second `sourceAt` gives, so it wraps where the mix does (only a whole-file loop has the element's own `loop`: on a fragment it would wrap to the file's start, which a start closer than the 80 ms drift tolerance would never correct; a fragment running to the file's end stops there and the next tick restarts it at its start, and one with an end is sought back on the tick that finds it past the end, at most a tick late). The page's `<audio>` elements never load, and its `<video>` elements play at volume 0. `data-volume` above 1 plays at 1, and `data-loudness` is not applied: a levelled track plays at its file's own level (see Follow-ups). Frame-exact playback is silent: it does not keep real time.
- **Draft render** shows the MP4 over the stage with the browser's own controls, until closed.
- **Several videos.** The viewer shows one video at a time, named by its URL's `video` parameter (`reel preview --video tall` prints a URL with it; without one, the first by name). The server puts the project's videos in the viewer's page, listed again on every load so a video added while the preview runs shows; a menu in the header lists them, and choosing one loads the viewer again on it, since its frames, timeline, findings and comments are that video's alone. The server sends each video's findings, named, on connect and whenever its file changes; the viewer keeps its own video's. The viewer names its video on its WebSocket, and the server sends it only the compile errors in modules that video's page has loaded (Vite's module graph from its entry), so a broken file of another video does not show over this one. As with one video, the list is sent again when the errors change, not when an edit only drops an import of a broken file. Comments are per video: `src/video.tsx`'s stay in `.reel/comments.json` and `.md`, and `src/videos/<name>.tsx`'s are `.reel/comments-<name>.json` and `.md`. The server sends each video's comments, named, and the list shows its own video's; a change names its video. `reel comments` takes `--video` like the other commands (with several videos and none named it exits 2). The Markdown's opening line names the video and its `--video` flag in a project of several.

### Review comments

**Chosen:** the viewer's review overlay. The user pauses, clicks an element of the video and writes a note; the viewer keeps every open note in `.reel/comments.md`, so the user tells the agent "see my comments", and the agent marks each done once fixed. Like the review overlay of the user's own Reveal.js template, on whose code it is based:
- **Pointing.** Paused, the element under the pointer is outlined. A click opens a comment box on it; the breadcrumb above the box runs from the whole video through each enclosing element (a `<Clip>` shows as `clip name`) and retargets the comment to one. Drag-selecting or double-clicking text comments on the element holding the selection and keeps the text as a quote. Shift+click adds or removes elements, for notes such as "align these two". "Comment on frame" in the header opens the box on the whole video.
- **Playing.** A click on the stage while it plays pauses it and does nothing else; play, a seek to another frame or a hot update closes an open box (its text kept in memory as a draft for that element, quote and frame; the element is told by its JSX line and box, so a hot update that remounts it keeps the draft) and drops the picks. The viewer stays a player: no mode to enter, nothing outlined while it plays.
- **What a click selects** is what the browser's hit test returns: the topmost element at that point. A clip's own box, which fills the canvas and paints nothing, takes no clicks (a style sheet the viewer adopts into the video's document says so), so a later layer does not hide what shows beneath it; a clip given its own background through `style` is passed through too, and is reached through the breadcrumb. Listeners run in the capture phase, so a handler in the video that stops propagation does not hide a click. An element of a hidden clip is never hit; in a transition the incoming clip is on top, even nearly transparent; an element covered by a later clip is reached only through the breadcrumb of what covers it, or by stepping to a frame where it shows. A `<video>` or `<canvas>` is selected as the element: what it draws is told only by its box and the note.
- **Naming an element.** Its JSX line (`data-reel-src`, `src/scenes/title.tsx:12`), tag, the first 60 characters of its text, and its box in video pixels (origin top left, at the video's width and height, not the scaled stage). An element without a line of its own (made by a library or `innerHTML`) is named by its nearest ancestor's line and a path of tags from it (`svg > path:nth-of-type(2)`). The comment records the frame, the deepest named clip showing (as `clipAt` picks it) and the frame counted from that clip's start.
- **Numbers.** Each comment gets the next number when it is saved and keeps it: a delete does not renumber, so "fix 3" means the same comment to the user and the agent. Numbers are stored with the comments and never given twice, even after Clear all: an old number in the agent's context must not name a new note. The list, the stage marks and the Markdown show the number.
- **The list** is the sidebar's Comments tab, beside Findings and closed until chosen; the tab counts the open comments. Per comment its number, frame and clip, target, quote and note, which edits in place, with jump (seeks to the frame, paused), Done (Reopen on a done one), and Delete (a second click confirms; Undo for 5 s). A line naming `.reel/comments.md` and Clear all head it. A done comment stays in the list, dimmed and marked done, until deleted; a card changes in place when it is marked done, so a note being typed in keeps its focus; another tab's edit of a focused note shows when it loses focus. At an open comment's frame, a numbered mark sits at each of its targets' recorded boxes; a mark on the timeline's ruler shows each open comment's frame.
- **Done.** Once it has fixed a comment, the agent runs `reel comments --done 3` (several: `--done 3,4`; a number that is not a comment marks none); the user may also click Done. The comment leaves `.reel/comments.md`, its marks leave the stage, and every open viewer shows it done within a moment. A command, not an edit of the Markdown: one call, nothing to parse back from text the agent may reword, and it works with no viewer running.
- **Storage.** The server owns the comments, in `.reel/comments.json` (`src/preview/comments.ts`; per video in a project of several, see Viewer features: Several videos): `{ next, video, comments }`, each comment as the viewer records it, `done: true` once done. The viewer posts every change (add, note, done, remove, restore) to `/__reel/comments`, one after another; keys typed while a note's save waits replace its text, so a slow disk gets one write per wait. Every writer (each preview's server, `reel comments --done`) applies its change to what is stored now under a lock file in `.reel/`, then writes the JSON and then `.reel/comments.md` from it, each by rename. Once the JSON is written the change stands: a failed Markdown write leaves the file behind until the next change, and is not reported as a failed change, which a retried Add would repeat. A `comments.json` that is not comments, or would give a number twice (a repeated number, or `next` not past them all), is an error, never read as none, so no change writes over it. The server pushes the comments to every open viewer over the socket, with a revision number so a tab drops an older copy; it watches `.reel/` and pushes what other writers stored. The viewer's socket reconnects each second after the server goes away, and takes the first push of a new connection as current, since a restarted server counts revisions afresh. The page names its project (a `reel-project` meta tag); every change carries it, and the server refuses one for another project (`409`), and a page that is pushed another project's comments reloads: another project's preview may take the port later. A reload, a restarted preview, another port or another browser opens the same comments; tabs share them and never reuse a number. A new comment's box keeps its text, read-only, or leaves it as the element's draft, until the server has stored it; a change the server cannot store is reported under the stage.
- **Outlines are the viewer's,** drawn in its own layer over the stage, never in the video's document; nothing a command captures can show them.
- **The Markdown,** `.reel/comments.md`, for the agent that reads it, and what `reel comments` prints; only open comments:

```
Review from reel preview: 2 comments open. f45 is frame 45 of the video (30 fps, from 0); "label f5" is frame 5 counted from the start of the named clip label. Boxes are x,y width×height in video pixels (320×180, origin top left). Each target is the JSX line that drew it. Once one is fixed, mark it done: `npx reel comments --done <number>`.

## 1 · f45 · label f5

- `src/video.tsx:17` p "Up 12%" at 20,100 79×27
- `src/scenes/problem.tsx:9` h2 "Rents doubled since 2015" at 200,40 344×32

Align these two on the left edge

## 2 · f45 · label f5

- `src/scenes/problem.tsx:9` h2 "Rents doubled since 2015" at 200,40 344×32

> Rents

Say rose, not doubled
```

  The first target is the element the box opened on, or the ancestor chosen in the breadcrumb; Shift+click picks follow. A comment on the whole video names its target `the whole frame`. Comments are in frame order, then by number. The intro states the video's size and rate as the viewer last saw them; boxes recorded before a change of size keep the old one. With no comment open the file says so in one line. The `AGENTS.md` block names the file in one line; the skill's review topic tells the agent how to read it, to run `reel check` and then `reel frames --at` the commented frames after fixing, and to mark each fixed comment done.

**Rejected:**
- The template's edit mode (editing text in place and rewriting the source): user decision; no editing tools in the viewer.
- Copy reference (`f126 · problem`), the button this replaces: a comment on the frame copies the same reference with the note, in the one format.
- A comment mode to toggle: one more state to be in; pausing is the mode.
- CSS selectors as an element's name: the JSX line is what the agent edits, as findings name it.
- Copying the comments as Markdown to paste into the agent, the first version's delivery: pasting is a step the user must repeat after every round, and the agent cannot say which comments it has addressed. With the file the user says "see my comments" and no copy is needed, so the Copy buttons went.
- `localStorage` for the comments: per origin, so they were tied to the preview's port, lost to another browser, and out of the agent's reach.
- The agent marking a comment done by editing `.reel/comments.md`: the server would parse back Markdown the agent may have reworded or rewritten whole.
- Keeping done comments in `.reel/comments.md`: the agent would read, every round, comments it has already fixed.

**Why:**
- User requirement: point at what is wrong in the frame and hand it to the agent as precisely as a finding, "similar to" their Reveal.js template's review overlay.
- User requirement: comments reach the agent through a file, so the user can just say "see my comments", and the viewer shows which ones the agent has addressed.

### The viewer is snappy: live DOM, real-time playback

**Chosen:**
- The viewer runs the video live in the user's browser (same runtime, same `seek`); nothing is screenshotted or encoded for preview. The stage is CSS-scaled to fit the window.
- Playback is real time and drops frames when a frame takes too long; "frame-exact" steps every frame instead.
- A save reaches the page as a hot update from the bundler (React Refresh for components, Vite's own for CSS), so components keep their state and the page its frame; a change no component boundary accepts reloads the page, which comes back to the frame.
- `<video>` plays natively during playback and seeks by `currentTime` when paused or scrubbing; the extracted-frame swap (see Media: Video) is used only for capture, where determinism matters.

**Rejected:**
- Frame-exact playback only: looks sluggish on heavy scenes.
- Streaming captured frames from the headless browser: slower and lower fidelity than running the page locally.
- The first version's own re-mount of changed modules (`src/viewer/hot.ts`, `remount`): the bundler's hot module replacement does it for any React app.

**Why:**
- User requirement: the viewer must be snappy and fast; resolution may be compromised for speed.

**Constraint:** targets: a save on screen in under 200 ms; scrub shows the new frame within one display frame on a typical scene.

How it works (slice R6):
- **The video runs in a same-origin iframe** that loads the page capture loads (`/__reel/page`). Its document is capture's, and none of the viewer's styles reach it. It takes pointer events only for review comments, whose listeners the viewer adds to each document it loads; keys pressed in it are handled as the viewer's own. Same origin, so `seek` is a direct call on the iframe's `window.__reel`, not a message: a seek's DOM changes are done before the next paint.
- **Seeks** coalesce: while one runs, later requests replace each other and only the latest runs next, so a slow frame drops the ones in between. Each document the iframe loads has its own queue: a seek still pending in a replaced document does not hold up the new one. Real-time playback seeks the frame of the wall clock on each display frame that reaches a new one; a seek the user asks for while playing stops and restarts the media, so a jump smaller than their drift thresholds still moves them; frame-exact playback seeks each frame in turn once the previous one is drawn and its time is up. A `<video>` is set by `currentTime`, which the browser decodes after the seek resolves, so in frame-exact playback its picture may trail by a frame.
- **The live page** (`src/runtime/live.ts`): the server's Vite has hot module replacement on and serves its real browser client, and the entry it serves loads React Refresh's preamble first, then boots the runtime with its hot context (`boot(load, root, import.meta.hot)`). Live, the runtime fixes `Date` at 0 as capture's Playwright clock does, and lets timers run, as capture does: React and the bundler's client need them, and lint and the determinism check catch a video driven by one. URLs the policy blocks are kept for the viewer as `network_request_blocked`, as capture reports them; a page error after boot is a `runtime_error` in the panel.
- **Hot update.** Once per save, after the update is applied: for a stylesheet (imported from a module or not), once the bundler has swapped it; for any other module, after React Refresh's synchronous re-render (16 ms after the last module arrives; the runtime registers a hook that runs just before it, with a fallback 100 ms on for a module that accepts itself without React Refresh); and then once Suspense shows no fallback (an edit that suspends shows its new tree only then; a later update supersedes the wait), the runtime reads the video's settings, clips and media again and tells the viewer (`ReelPage.onUpdate`), which seeks the frame it showed, so CSS animations and video are positioned for it, and redraws the timeline and soundtrack. A component that throws leaves the error over the stage; React Refresh renders a failed root again on the next save, so the fix recovers it in place. A module that does not compile keeps its last version on screen, with the compile error (Vite's, at its file and line) over it until the module compiles again or its file is removed. (A broken module that only stops being imported keeps its error until then: telling which modules the page still uses would mean reading Vite's module graph.) A module that compiles but throws while it loads keeps its last version on screen with no finding: the bundler's client catches the failed import and only logs it, and reading its log would tie the viewer to its wording. `reel check` reports the error. A page whose boot failed gets no hot updates (Vite does not propagate through a module it never analysed), so the viewer loads it again on the next change the watcher sees.
- **The cache.** The live entry changes Vite's optimizer hash, so the preview pre-bundles into `.reel/cache/vite-preview/`: one shared directory would be rebuilt each time a preview and another command took turns.
- **The watcher.** Vite's file watcher drops a second change to one file within 50 ms of the first, and Vite then serves the stale module until the next save; the preview's watcher waits for writes to settle (10 ms) instead, which merges them. It ignores `.reel/`.
- **Video:** each `<video>` (`LiveMedia` in `src/runtime/live.ts`) loads (`MediaHold` holds only `<audio>` in a live page), plays at volume 0 while the viewer plays (`ReelPage.setPlaying`), is corrected when it drifts more than 0.25 s, and otherwise is paused and set by `currentTime` on every seek; it is hidden outside its clip's frames and its fragment, as in capture. Pausing the transport stops every video.

Measured in slice R6 in headless Chromium through Playwright on `test/fixtures/preview` (`test/preview.test.ts`, 16-core Intel Core Ultra 7 356H, the file run alone): a save to a component is on screen 45–47 ms after the file is written (six saves to two scene files; 10 ms of it the watcher's settle, 16 ms React Refresh's debounce), a save to a stylesheet 27 ms, each at the same frame and without a reload, with its change checked in the page; a change of a clip's length takes the same. "On screen" is the viewer's next animation frame after the page's seek for the update resolved. During a drag across the timeline, the page's seeks take 0.9 ms median, 1.5 ms at the 95th percentile and 2.9 ms at most (seek duration in the page, not paint; the page's timer is coarsened to 0.1 ms), well inside a display frame. A draft render of the 80-frame fixture plays 1.8 s after the click.

## Implementation

### TypeScript on Node with Playwright

**Chosen:** TypeScript, Node 24 (ESM only), Playwright (Chromium). Tooling: Vite for bundling, Vitest for tests, Oxlint for linting, Oxfmt for formatting, `tsc --noEmit` for types, npm as package manager. GitHub Actions runs lint, types and tests on every pull request.

**Rejected:** Python with Playwright: the in-page helper, layout audit and lint parser must be JavaScript anyway, so Python would split the codebase in two.

### Tests run real Chromium and FFmpeg, several files at once

**Chosen:** `npm test` is the only gate (`npm run check` adds lint, format and types), so it must pass every run, on an idle machine and under load. Rules the suite keeps (`vitest.config.ts`, `test/build.ts`, `test/temp.ts`):
- **Two groups.** Files run a quarter as many at a time as there are CPUs (four on 16); the files that time something against the wall clock (`audio`, `preview`: audio analysis, a save on screen and a scrub) run afterwards, one at a time, so their numbers measure `reel` and not the other files. Each judges the best of several measurements (seven saves), since on a shared machine a single one can measure the neighbours' load. More at once only queues on the CPU: most files keep about four processes busy (Chromium workers, FFmpeg, the CLI).
- **Two workers.** A command a test runs gets `--workers 2` unless the test is about the count (`withWorkers` in `test/reel.ts`); the default, half the CPUs, starts eight browsers per command. Frames are small (320×180) unless the assertion is about size or a threshold that scales with it.
- **Temporary directories.** The global setup makes one directory for the run (`reel-tests-<pid>-*`, removed by its teardown) and touches it every 10 s while the run lives; a run removes such directories untouched for 5 minutes, left by killed runs. Not by whether their pid is alive, as before slice R8: a run in another pid namespace (an agent's sandbox sharing `/tmp`) sees every other run's pid as gone, and its sweep removed live runs' directories mid-run. The prefix changed with the rule so that older checkouts, which still sweep `reel-suite-*` by pid, leave these alone. Each test file gets its own inside it as `TMPDIR`, so the CLI, FFmpeg and Chromium it starts write there too; it is removed when the file ends, pass or fail, and a `reel-*` entry a command left in it fails the file. Tests make directories with `tempDir`, never `mkdtemp` in the system temp directory. Fixtures under `test/fixtures/` are read-only, since files running at once share them: a test that edits one copies it first, and the run fails if anything appears there.
- **Sharded in CI.** On GitHub's 4-vCPU runners the suite took 844 s in one job, 342 s of it `test/check.test.ts`, and two tests ran past the 60 s test timeout. CI runs lint, format and types in one job and the tests in four, `vitest --shard`, each a quarter of the files with the timed ones last; `npm run check` runs all of it locally. Vitest assigns files to shards by a hash of their path, not by duration, so a file that takes far longer than the others is split: `check.test.ts` (each measured code, scenes, sampling), `check-page.test.ts` (what the page and the compiler report) and `check-cases.test.ts` (cases that once went wrong), with their helpers in `test/check.ts`. A test that checks several 1920×1080 videos (the scaffold whole and by scene, the skill's examples) names its own timeout and why.
- **Conditions, not delays.** A test waits for the state it needs (a viewer element, an output line, a file), bounded only by the test timeout; it never sleeps a fixed time hoping the state has arrived. A test that changes a shared fixture copy restores it in a `finally`, so one failure does not cascade into the next tests. No retries.

**Why:**
- A flaky or slow gate gets ignored; the suite's time and reliability are part of the product's speed requirement.

### One npm package; FFmpeg and Chromium from the system

**Chosen:** a single npm package, which is also the library projects import (`src/lib`). The viewer is bundled with Vite; the project and the library are served to the page by Vite's development server (see below). FFmpeg must be on `PATH`; Chromium is installed by the Playwright CLI of `reel`'s own install, whose path `reel doctor` prints (`npx playwright` in a project can fetch another Playwright, whose Chromium revision `reel` does not launch). `reel doctor` reports both, plus optional whisper.cpp and the size of the project's `.reel/`. Runtime dependencies: Playwright, Vite, `@vitejs/plugin-react` and TypeScript; React and React DOM are peers the project installs. Lint (slice R4) adds `oxc-parser` (JavaScript AST, the Oxc parser the toolchain already uses) and `css-tree` (a fast, tolerant CSS parser with source positions). parse5, which read the first version's `scene.html`, went with it in slice R1.

Until it is public, `reel` installs from its private Git repository: `npm i github:glattziehen/reel#<ref>`, with access through the user's SSH key. `dist/` is not committed, so the `prepare` script builds it; npm runs `prepare` for Git dependencies after installing their development dependencies. It builds only when `dist/` is missing: npm also runs `prepare` in the directory of a `file:` dependency on every install of the project, where an installed `reel` has no sources and the checkout's `dist/` is in use by the tests (an unguarded build made `reel init` from the checkout 7.6 s instead of 0.7 s). A global install from Git (`npm i -g github:…`) fails: npm's preparing install does not put `reel`'s dependencies in the clone (`vite: not found`, npm 11); to get a global `reel` for `reel init <dir>`, pack it first: `npm pack github:glattziehen/reel#<ref>`, then `npm i -g ./reel-<version>.tgz`.

**Rejected:** a monorepo of runtime, checks and CLI packages: pays off only if someone consumes the runtime without the CLI.

### Vite serves the project to the page

**Chosen:** every command that opens the page (`check`, `frames`, `inspect`, `render`, `preview`, `diff`) starts Vite's development server in middleware mode inside the `reel` process (`src/browser/vite.ts`), behind the existing local server and its rules (see Rendering: Only the project and the runtime are reachable). Files are transformed on request and dependencies pre-bundled into `.reel/cache/vite/`, so a second run is warm. One server at a time holds that cache, under `.reel/cache/vite.lock` until it closes; a command that finds it held pre-bundles into a directory of its own (`.reel/cache/vite-own-*`), removed when it closes; the preview's `vite-preview/` is claimed the same way. Two servers that pre-bundled into one cache at once (two commands started together on a project without a cache) renamed each other's dependencies away, and one page never mounted: found in slice R8, where two `reel diff` runs start together. `preview` turns hot module replacement on; the others leave it off. The project is compiled with `reel`'s JSX runtime in development mode (see Checks: Measured findings point at the JSX line). `reel` therefore depends on `vite`, `@vitejs/plugin-react` and `typescript` at run time, and on `react` and `react-dom` as peers the project installs.

How it is set up (slice R1):
- The page (`/__reel/page?video=<name>`; a name that cannot be a video's is a 404) loads one module, `/__reel/entry/<name>.js`, which a plugin serves: it imports `boot` from `reel/runtime` and passes it `() => import("/src/videos/<name>.tsx")` (or `/src/video.tsx`), the project root and the file, which findings about the default export name. A name that is no video of the project boots into a `runtime_error` that says so. The import is dynamic so a video that fails to load becomes a finding, not a page that never boots.
- The project's own `vite.config` is not read: the configuration is `reel`'s.
- One instance of everything that holds state. React and React DOM are deduplicated (`resolve.dedupe`), so the copy `reel` imports from a linked checkout is the project's. `reel` is never pre-bundled (`optimizeDeps.exclude`, and the plugin drops the `reel/jsx-*-runtime` entries the React plugin adds to `optimizeDeps.include`): a pre-bundled copy of the JSX runtime was a second instance, and its source root was never set, so every `data-reel-src` held an absolute path.
- `reel`'s modules (`dist/lib/`) are one build with four entries (`index`, `jsx-runtime`, `jsx-dev-runtime`, `runtime`) that share chunks, so the library, the JSX runtime and the page runtime share one frame store.
- Without hot module replacement, Vite's transformed modules still import its browser client (`/@vite/client`: every CSS import does), which opens a WebSocket to the server; the network rules block it and the page reported `network_request_blocked` and a `runtime_error`. The local server answers that URL with a stand-in that adds and removes `<style>` elements and ignores hot-update calls. `preview` (R6) serves the real client, whose WebSocket reaches Vite only through the server's `Host` and `Origin` checks, and its entry loads React Refresh's preamble before the runtime (see Agent surface: The viewer is snappy).
- In middleware mode Vite answers a module it cannot transform with a 500 and only logs the error. `reel` gives Vite a logger that turns each logged module error into a `runtime_error` with its file and line (one per error of a failed parse); when the page then fails to boot, these replace the browser's "Failed to fetch dynamically imported module".
- `NODE_ENV` is set to `development` before Vite starts: the React plugin compiles JSX without source positions when it is `production`.
- The package ships declarations (`dist/types/`, emitted by `tsc -p tsconfig.lib.json` in `npm run build`), so a project type-checks against the built package; `reel/jsx-runtime` also exports React's `JSX` types for `jsxImportSource: "reel"`, and `reel/client` the declarations of non-code imports (see Project lifecycle). The scaffold's `tsconfig.json` sets `preserveSymlinks`, so those declarations find `@types/react` in the project, as Vite's `dedupe` finds `react`: without it TypeScript follows the `file:` link to the `reel` install, which has React's types only when it is a checkout with development dependencies, and a project linked to an installed `reel` reported every JSX element as `type_error` (TS7026).
- React's development build, Vite's default. Measured in slice R1, a seek takes 0.26 ms on average with it and 0.07 ms with the production build (pre-bundled with `NODE_ENV=production`), 0.5% of a 45 ms capture; the development build's error messages are readable, where the production build's are numbered links.

**Rejected:** a production build per command: one bundling pass before the first frame of every command, and no source positions.

**Budgets**, measured in slice R1 on the machine of the Rendering section (16-core Intel Core Ultra 7 356H, load under 2) at 1920×1080. There is no scaffold before slice R2, so "scaffold" is the first version's scaffold ported to React: its intro scene (a title, 24 dots, a CSS spinner, a progress bar) as one 300-frame clip. "Heavier" is a 395-frame project of five clips joined by `fade`, `slide` and `wipe`, with gradients, a full-frame canvas drawn in an effect, and 96 animated tiles. Times are wall time of the CLI, including Node start, Vite, Chromium launch and boot. The first version's numbers are the baseline: `reel snapshot --review` 0.8 s, `reel check` 2.2 s, render 86 fps at 8 workers.

| Measure | Budget | Measured |
|---|---|---|
| `reel frames --at 0`, warm cache | ≤ 1.2 s | 0.68–0.76 s (scaffold) |
| `reel frames --at 0`, cold cache (first run after install) | ≤ 3 s | 0.73–0.75 s (scaffold), `.reel/cache/vite/` removed first: pre-bundling React takes tens of milliseconds |
| `reel check`, warm, types included | ≤ 3 s | 2.3–2.5 s, median 2.4 s over 7 runs (scaffold of slice R2, 135 frames, 20 samples, 0 findings; slice R4 on top of R5, at load 4–5 from other work, where `frames --at 0` took 0.71–0.75 s). Phases: Node and the CLI's imports about 0.3 s; lint 24 ms and types 0.09–0.11 s, both beside the boot of 3 browsers (0.38–0.42 s from the check's start); the sweep 1.3–1.6 s, 3 chunks of up to 8 samples on 3 workers |
| Render, 8 workers | ≥ 75 fps | 82–83 fps (scaffold, 300 frames, 3.6–3.7 s); 67–70 fps (heavier, 395 frames) |
| Seek of one frame in the page (React render and commit) | ≤ 2 ms median | median 0.1 ms (heavier, 1,185 seeks), 0.2 ms (scaffold, 900) and 0.4 ms (a montage of 1,000 clips, 3,000), at the page timer's 0.1 ms resolution; mean 0.23–0.41 ms; slowest 2–3.4 ms |

Capture, not React, sets the render rate: a PNG capture of the heavier project's frames takes 62–64 ms at one worker, against 47 ms for the scaffold, and the seek is under 1% of either. The heavier project's 68–70 fps is below the budget, which is stated for the scaffold; content that costs more to raster and encode renders slower, as in the first version (see Media: the table of slice 6).

The scaffold of slice R2 (`reel init`: 1920×1080, 30 fps, two clips joined by `fade`, 135 frames), measured with a load of 2–5 from other work: `frames --at 0` 0.87–0.90 s; render at 8 workers 2.7 s wall, 2.2 s of it rendering (62–63 fps). Its 4.5 s video is too short for the fixed cost of launching eight browsers to vanish in the rate, so the 300-frame number above stays the budget's measure.

`reel check` after JPEG fingerprints, the concurrent alternate view and 2 samples a second (2026-12-08; wall time, 5 interleaved runs each against `main` at load under 4 before each run, median): the scaffold of `reel init` 3.00 s to 2.31 s (27 samples to 17); a 20 s video of three scenes 8.70 s to 3.78 s (87 to 47 samples); the 87 s video of `test/bench/setup.ts` 23.0 s to 10.9 s (362 to 188). CPU of one run of the 20 s video, all processes: 57.5 s to 26.4 s (renderer 21.3 to 9.4, GPU process 12.4 to 6.3, browser 11.3 to 5.0, Node 11.0 to 4.9). Per sample after the change: the forward JPEG 50 ms, contrast 150 ms (the diagnostic view's seek 37 ms, its two clipped captures 42 ms each), the alternate view beside them; boot about 0.85 s. What remains is page loads (about 0.4 s of CPU each, two per chunk of 8) and captures; a machine this busy is CPU-bound, so more workers do not help.

`reel check` after comparing only each chunk's first sample, the booted page as a worker's first view, even chunks, the diagnostic view opened with the chunk and Node's compile cache (2026-12-08; 5 interleaved runs each against `main`, median wall time; load 2–17, mostly from the runs themselves): the scaffold 2.29 s to 1.81 s; the 20 s video 3.73 s to 3.20 s; the 87 s video 10.61 s to 8.92 s. CPU of all processes, median: 8.5 s to 6.9 s, 26.2 s to 20.5 s and 97.6 s to 69.6 s. Findings were identical on all 15 pairs of runs. The compile cache alone: about 0.1 s off the scaffold (median 1.82 s against 1.91 s with `NODE_DISABLE_COMPILE_CACHE=1`, 6 interleaved runs).

A missed budget is an open question for the user before slice R2 starts, with the measurements; the fallbacks are a production build cached by content hash, and a server kept alive between commands.

**Revisit when:** a budget is missed.

## Naming

### Name the project `reel`

**Chosen:** `reel`; CLI binary `reel`; repository `glattziehen/reel` (private), cloned at `~/code/reel`.

## Interfaces

### Library (`import … from "reel"`)

```ts
// Structure
function Reel(props: { width: number; height: number; fps: number; frames?: number; children: ReactNode }): ReactElement;
function Clip(props: {
  frames?: number;            // length; may be omitted when a direct child Clip or Montage gives it
  start?: number;             // frames into the enclosing clip, default 0; not inside a Montage
  name?: string;              // unique label; selects the clip with --scene
  enter?: Transition;         // inside a Montage, not on its first clip
  style?: CSSProperties; className?: string;
  children: ReactNode;
}): ReactElement;
function Montage(props: { children: ReactNode }): ReactElement;   // children: Clip elements

// Transitions, for Clip's `enter`
type Side = "left" | "right" | "top" | "bottom";
function fade(frames?: number): Transition;                       // default length: 0.6 s at the video's fps
function slide(from?: Side): Transition;                          // default length and side ("right")
function slide(frames: number, from?: Side): Transition;
function wipe(from?: Side): Transition;                           // default length and side ("left")
function wipe(frames: number, from?: Side): Transition;

// Entrance: a style to spread first in an element's `style`
function appear(frame: number, order?: number): { opacity: number; translate: string };  // see Authoring model: Motion defaults

// Time
function useFrame(): number;   // current frame, 0 at the enclosing clip's first frame; the video's frame outside any clip
function useReel(): { width: number; height: number; fps: number; frames: number };

// Arithmetic: pure functions
type Ease = (p: number) => number;
function progress(frame: number, from: number, to: number, ease?: Ease): number;  // 0 at or before `from`, 1 at or after `to`
function lerp(a: number, b: number, p: number): number;                           // a + (b − a) · p; p is not clamped, so an overshooting ease overshoots
const ease: { linear: Ease; in: Ease; out: Ease; inOut: Ease; back: Ease; spring: Ease };
function random(seed: number | string): number;                                   // in [0, 1), the same for the same seed

// Footage
type Region = [x: number, y: number, w: number, h: number];                      // in the source's own pixels
function zoom(region: Region, p?: number): string;                                // object-view-box value: whole frame at 0, region at 1 (default)

// Captions: see Audio: Captions from word timestamps
type Caption = { words: string[]; active: number; start: number; end: number };
function caption(line: { fps: number; words: { text: string; f0: number; f1: number }[] }, frame: number, chars?: number): Caption | null;  // line: reel audio --json, imported

// Cues: see Audio: Scenes timed by their lines
function cue(line: { fps: number; words?: { text: string; f0: number }[] }, phrase: string, nth?: number): number;  // f0 of the nth occurrence; throws (timeline_invalid) when absent
```

`ease.back` and `ease.spring` overshoot 1 before settling on it. All sixteen names are also declared for `tsc` by the package's own types.

### Markup

| Element / attribute | Meaning |
|---|---|
| `<audio src>` | Sound, mixed at render. Starts on the first frame of its enclosing clip, is cut where that clip stops showing. |
| `<video src>` | Footage; shows the source frame for each video frame from the first frame of its enclosing clip. Its sound is in the mix unless it has `muted`. |
| `` src={`${clip}#t=4`} ``, `src="/clip.mp4#t=4,9"` | The standard media fragment: start 4 s into the file; optionally stop at 9 s. |
| `data-volume="0.8"`, `data-volume="0:0 15:1"` | Linear gain of an `<audio>` or `<video>` in the mix, default 1; or `frame:gain` points from the clip's first frame, linear between them. See Audio: The mix. |
| `data-loudness="-16"` | Integrated loudness in LUFS an `<audio>` or `<video>` is levelled to in the mix, before `data-volume` scales it. See Audio: The mix, Loudness per track. |
| `loop` on an `<audio>` | Repeat the sound, or its `#t=` stretch, until its clip stops showing. `timeline_invalid` on a `<video>`. |
| `data-speed="2"`, `data-speed="fit"` | Rate of a `<video>` or `<audio>`, picture and sound; `fit` plays `#t=a,b` over its clip. See Media: Footage timing. |
| `data-hold` on a `<video>` | Keep the picture of its end until the clip ends, its sound silent; see Media: Footage timing. Ignored on an `<audio>`. |
| `<img src>`, CSS `background-image` | Stills; see Media: Images. An animated GIF, APNG, WebP or AVIF in an `<img>` loops from its clip's first frame; see Media: Animated images. |
| `data-hold` on an animated `<img>` | Play it once and keep its last frame until the clip ends. |
| `data-fit` | Shrink the element's text to the largest size that fits its box, down to the minimum text size; see Authoring model: Text that fits its box. |

`src` is a bundler import (`import clip from "./clip.mp4"`) or the path of a file in `public/` (`/clip.mp4`; a relative `clip.mp4` resolves from the root too, as the page has `<base href="/">`).

### CLI

Every command accepts `--json` and runs in the project of the current directory (the nearest `package.json` that depends on `reel`). Exit code 0: no `error` finding; 1: at least one; 2: the command could not run (bad flags, no project, a missing tool), with `--json` printing `{ error: string }`. SIGINT, SIGTERM and SIGHUP end a command at once with exit code 128 + the signal number. A command whose video does not mount prints `{ findings }` alone and exits 1. Every command that opens a video takes `--video <name>`; with several videos and none named, `check` and `render` cover every video and print `{ videos: [{ video, …output }] }`, `frames`, `inspect`, `diff`, `audio` and `comments` exit 2, and `preview` opens on the first (see Project lifecycle: Several videos). Frame numbers are whole and count from 0; with `--scene <name>` they are local to that clip, and the command works on that clip's frames only. In `--at` and `--range` of `check`, `frames`, `inspect`, `diff` and `render`, a negative frame counts from the end of that scope: `-1` is its last frame, `--range -30--1` its last 30, `--range 90--1` from 90 to the end, so an agent names the end without first finding the length. `a-b` stays the one range syntax: each side is an optional `-` and digits, so the separator is the first `-` after a digit and no form is ambiguous; a second syntax (`a..b`) would be one more thing to learn for the same ranges. `--at -1` is taken as a value, not a flag (`parseArgs` alone would refuse it), since no flag starts with a digit. One parser reads them (`parseFrames`, `parseRange` in `src/cli/command.ts`) and one function resolves them once the scope is known (`fromEnd`, `rangeFromEnd` in `src/runtime/frames.ts`); output and finding spans always name resolved, non-negative frames. A frame outside the scope either way fails with exit 2, as one past the end always did; so does a range whose resolved end comes before its start (`--range 50--20` on 60 frames is 50-40). `reel frames <file>` keeps non-negative seconds: they are `#t=` times, which have no negative form, and seconds before a file's end name no frame as `-1` does.

| Command | Purpose | Key flags | `--json` output |
|---|---|---|---|
| `reel init [dir]` | Scaffold or refresh a project; see Project lifecycle | `--bare` (a new project's video has no example scenes) | `{ changes: { path, action }[] }` |
| `reel check` | Types, lint, then determinism, layout, contrast and timing on sampled frames, and the mix (not with `--at`); writes `.reel/findings.json`, or `.reel/findings-<name>.json` for `src/videos/<name>.tsx` (the `--json` output, plus `scene` with `--scene`) | `--video <name>`, `--scene <name>`, `--range <a-b>`, `--at <f,…>`, `--samples <per-second>`, `--workers <n>` | `{ findings: Finding[], sampled: number[] }` |
| `reel frames` | Contact sheets; see Agent surface: Eyes | `--video <name>`, `--at <f,…>`, `--range <a-b> --count <n>`, `--cuts`, `--scene <name>`, `--crop <x,y,w,h>` (with `--at` alone), `-o <dir>` (default `.reel/frames/`, or `.reel/frames-<name>/`), `--workers <n>` | `{ sheets: string[], frames: number[], crop?: { x, y, w, h, scale }, findings: Finding[] }`; `crop` only with `--crop`: the region shown, clamped to the canvas; paths absolute |
| `reel frames <file>` | A source file's sheet with a pixel grid, and where its picture changes; times in seconds of the file | `--at <s,…>`, `--range <a-b> --count <n>`, `-o <dir>` (default `.reel/frames/` in a project, else `./.reel/frames/`) | `{ sheets: string[], times: number[], width, height, duration, changes?: { t0, t1, box: Rect }[], findings }`; `changes` only without `--at` and `--range`; paths absolute |
| `reel inspect` | Text dump of one frame, or of how elements change over frames *a* to *b* | `--at <f>` or `--range <a-b>` (one is required), `--video <name>`, `--scene <name>`, `--clip <name>` (elements in that clip, at any depth), `--source <file[:line]>` | `FrameDump`; with `--range` `MotionDump` |
| `reel comments` | The open review comments from `reel preview`, as in `.reel/comments.md` (`.reel/comments-<name>.md` for `src/videos/<name>.tsx`); `--done` marks comments fixed (exit 2 for a number that is not a comment) | `--video <name>`, `--done <n,…>` | `{ comments: Comment[] }`: the open ones, after `--done` |
| `reel preview` | The live viewer; runs until interrupted; its rate menu plays and draft-renders at another rate (see Rendering: Output frame rate) | `--video <name>`, `--port <n>` | `{ viewer }` |
| `reel render` | Encode an MP4 | `--video <name>`, `-o <file>` (default `render.mp4`, or `render-<name>.mp4`), `--range <a-b>` (frames *a* to *b* inclusive), `--scene <name>`, `--fps <n>` (the MP4's rate; default the video's fps; samples between frames, timing unchanged), `--draft`, `--scale <n>` (the MP4 at *n* times the video's size, same layout), `--capture <n>` (captured pixels per CSS pixel, at least `--scale`; default the larger of 2 and `--scale`; neither with `--draft`), `--crf <n>`, `--preset <name>`, `--workers <n>` | `{ path, quality, fps, frames, seconds, findings }`; `fps` and `frames` are the MP4's; `quality` is `"draft"` or `"full"` |
| `reel audio <file>` | Duration, peak, loudness, beats and word timestamps, with times in seconds and, in a project, in frames at its fps | `--video <name>`, `--model <path>` | `{ duration, frames?, fps?, peak?: { t, frame?, db }, loudness?, tempo?, beats: number[], beatFrames?: number[], words?: { text, t0, t1, f0?, f1? }[], findings }`; the frame keys only in a project |
| `reel audio` (no file) | In a project: the mix as the render hears it, without encoding; see Audio: Ears for the mix | `--video <name>`, `--scene <name>` | `{ fps, frames, loudness?, peak?: { frame, db }, tracks: { src, file?, line?, voice, frames?: [first, last], loudness?, peak?, gain?, ranOut? }[], segments: { frames, clip?, loudness?, voice? }[], limiter: { frames, db }[], silences: { frames, after? }[], findings }`; `src` relative to the project, levels in LUFS and dBFS, `voice` in a segment the voice's lead in dB, `gain` a levelled track's gain in dB |
| `reel doctor` | Report FFmpeg, Chromium, whisper.cpp, and the size of `.reel/` | | `{ tools: { name, found, version?, required }[], cache?: { path, bytes } }` |
| `reel diff` | Compare frames with a git revision; see Checks: `reel diff` compares against a git revision | `--video <name>`, `--base <rev>` (default `HEAD`), `--at <f,…>`, `--workers <n>` | `{ findings, images: { finding, frame, path }[] }`; paths absolute |

### Page contract (for the renderer)

Set by the runtime once the video is mounted and ready (types in `src/runtime/index.ts`). Slice R1 implements `width`, `height`, `fps`, `frames`, `seek`, `settle`, `clips` and `findings`; `probe` with R3, `media`, `useFrames` and the findings of `settle` with R5, `setPlaying` and `onUpdate` with R6. A video that cannot mount sets `window.__reelFindings` instead. The viewer's page is booted live (see Agent surface: The viewer is snappy); `useFrames` is capture's and `setPlaying` and `onUpdate` the viewer's, each a no-op in the other.

```ts
window.__reel = {
  width: number; height: number; fps: number;
  frames: number;                          // the video's length
  seek(frame: number): Promise<void>;      // frame may be fractional (a render at another rate); renders the frame synchronously, positions CSS animations, resolves when nothing is suspended; the live page fits data-fit text here
  settle(): Promise<Finding[]>;            // fonts and visible images ready, then data-fit text fitted; new media findings
  clips: ClipInfo[];                       // every Clip, parents before children
  findings: Finding[];                     // notes found at boot: timeline_cut
  media: MediaInfo[];                      // every <video> and <audio> in the tree at boot
  probe(): ProbedElement[];                // the current frame's rendered elements, each with its data-reel-src
  useFrames(sources: FrameSources, captures: Samples[]): void;  // capture only: each <video> shows the frames extracted for `captures`; a capture is a window of frames with an optional sample grid (see Rendering: Output frame rate)
  setPlaying(playing: boolean): void;      // viewer: <video> plays natively between seeks
  onUpdate(listener: () => void): void;    // viewer: after each hot update, once the settings, clips and media above are read again
};

type ClipInfo = {
  id: string;              // stable: position in the clip tree
  parentId: string | null;
  name?: string;
  start: number;           // first frame in the video's frames
  frames: number;
  overlap: number;         // frames shared with the previous clip of its montage (its `enter`), else 0
  source?: string;         // its <Clip>'s JSX line, "src/video.tsx:9" (R8: `reel diff` reads what the clip shows from there)
};

type MediaInfo = {
  clip: string | null;     // ClipInfo.id of the enclosing clip
  kind: "video" | "audio";
  src: string;             // URL path the page loads, without its leading `/`; the CLI finds the file (public/ first, as Vite)
  offset: number; end?: number;   // seconds into the file, from the #t= fragment
  speed: number;           // data-speed, "fit" resolved; default 1
  hold: boolean;           // data-hold on a <video>; false for <audio>
  volume: { frame: number; gain: number }[];   // data-volume: one point for a constant gain; frames from the clip's first frame
  loudness?: number;       // data-loudness: LUFS the track is levelled to before its volume
  loop: boolean;           // loop on an <audio>
  audio: boolean;          // in the mix: every <audio>, a <video> without `muted`
  source?: string;         // its JSX line, "src/scenes/intro.tsx:9", for findings
};
```

A clip is visible on `[start, start + frames)`, cut by its ancestors' windows. Clips are read from the DOM after the first render: each `Clip` renders one `<div data-reel-clip>` carrying its first frame, length, overlap, name and JSX line, so a clip inside a component is found as well as one written in `video.tsx`.

### `FrameDump` (`reel inspect`)

```ts
type FrameDump = {
  frame: number; seconds: number;
  elements: {
    clip?: string;                      // innermost named clip
    source: string;                     // "src/scenes/intro.tsx:9"
    tag: string;
    text?: string;
    rect: { x: number; y: number; w: number; h: number };
    opacity: number;
    z: number;                          // paint order, 0 at the back
  }[];
  findings: Finding[];
};
```

**The probe** (`src/runtime/probe.ts`) walks the stage's subtree in the page's one document, skipping subtrees under `display: none` (so every inactive clip) or below 1% composited opacity, and does not enter shadow roots. Per element it records its source (see Checks: Measured findings point at the JSX line), its place among the stage's elements of that source in document order, hidden ones included (`nth`, which names it across frames), a number that stays with its DOM node for the life of the page (`id`, which follows it across frames), its innermost named clip (a clip's own element is in that clip) and the `ClipInfo.id` of its innermost clip, named or not (`clipId`, which the checks use to tell the two sides of a transition apart), its border box in canvas pixels with transforms applied, the part of it inside the canvas, its `overflow`-clipping ancestors and the `inset()` clip paths on it and its ancestors (what `wipe` sets; resolved in the element's own box and scaled onto its axis-aligned bounds, so on a mirrored or rotated element it is approximate; other clip shapes are not measured), composited opacity, and paint order after CSS 2.1 Appendix E for stacking contexts, positioned layers and `z-index` on flex and grid items. Within one layer, elements are in document order: a float paints before in-flow blocks that come after it, where Chromium paints it over their backgrounds, a flex or grid item moved by `order` keeps its document position, and a `z-index` on an item inside a `display: contents` wrapper counts as if the wrapper's parent did not lay out items. All are rare in a video frame; the first version kept the first. For the measured checks of slice R4 it also records its own words (per run and line: content box, ink from the font's metrics, size on screen), its font size on screen, padding box, the rect its own text may paint in (inside its clipping ancestors, its own `overflow` and the clip paths), the `filter`s on it and its ancestors, what it paints (image, background, border), whether it is inline-level, displaced (by a `transform`, `translate`, `scale`, `rotate` or `position: relative` offsets) or `display: contents`, its glyphs' computed fill colour, and whether it is a `<video>` or animated `<img>` showing its held picture (`data-reel-held`). It reaches Node as one JSON string: Playwright's value serializer took ten times longer than the walk on a frame of a thousand elements.

**Rows.** An element is a row when it is `visibility: visible`, some of its box lies inside the canvas and its clipping ancestors, and it paints text or a box. An inline element that adds only text (unpositioned, untransformed, opacity 1, no paint) is folded into its parent's text instead, so `Costs <b>rise</b>` is one row, unless the parent has no box (`display: contents`); a folded child clipped entirely out of sight adds no text. Whether text shows is decided by element boxes, not by each word: text pushed out of its own box (`text-indent`) is still listed. The measured checks of slice R4 judge words. Rows are in paint order, `z` counting from 0; text is cut at 80 graphemes. The text view is headed by the frame's label and the row count, and collapses each run of three or more consecutive rows without text that share clip, source line, tag, size and opacity into one line with their bounds and a count (`src/scenes/bars.tsx:25 ×6`): particles, chart bars, grid cells.

### `MotionDump` (`reel inspect --range`)

```ts
type MotionDump = {
  from: number; to: number; fps: number;      // frames counted as --at counts them
  elements: {
    key: string;                        // "src/scenes/intro.tsx:9", "…:9#2" when the line drew several
    clip?: string; source: string; tag: string;
    runs: {                             // consecutive frames with equal values; none where it is not a row
      from: number; to: number;
      rect: { x: number; y: number; w: number; h: number };
      opacity: number; text?: string;
    }[];
  }[];
  findings: Finding[];
};
```

Each frame's rows are those of `FrameDump`, rounded the same way. An element is followed across frames by its DOM node (the probe's `id`), so a removed list item leaves (`gone`) and hands nothing to the next. Its key names it by its JSX line and, when that line drew more than one element in the range, `#n`: its place among the line's elements in document order, hidden ones included (the probe's `nth`), on the first frame it shows, from 1. Clips stay mounted, so the third item of a list is `#3` whether or not the first two show yet; a later element first seen in a place a removed one held is `#2b`. Elements are ordered by the first frame they show on, then back to front on it. Paint order is left out: it shifts whenever any element appears, and `--at` gives it for a frame.

The text view is headed `f30-60 · 1.00-2.00s · 9 elements, 4 change`, then a block per element: `<key> <tag> · <clip> · "<text>"`, and indented lines.
- `f30-34  x 40 y 80 w 560 h 55 opacity 0`: every value, where it shows: at the range's first frame, and where it appears or comes back; over the frames it holds them.
- `f34-49  y 80→46→40  opacity 0→0.8→1`: a move, only the values that change, at its first, middle and last frame; the middle shows how much of the change falls in each half (here most falls in the first, as in an ease-out). A move is a run of frames each different from the one before in which no value turns back, so an overshoot is two moves that meet at the turn. Motion and rest are told apart on unrounded values: a drift of a fraction of a pixel a frame is one move, not a line per pixel; a move too small to change a printed value prints nothing, and a value is printed when any of its three samples differs, so rounding that returns a value to where it started still shows (`w 10→11→10`).
- `f50  gone`: it is no longer a row (hidden, out of the canvas, or below 1% opacity).
- A text that changes within a move lists each text with the frame it starts on, `text "A", f35 "B", f36 "A"`, so one that shows for a single frame is not lost; beyond four, the first and the last with the count of changes: `text "C" … f30 "Costs" (12 changes)`.

Consecutive blocks of one line that differ only in where they first show share one (where they come back is compared whole): `src/scenes/bars.tsx:25#1-6 span ×6`, its first line giving the bounds of the values that differ (`x 62…512`).

Memory grows with the rows seen, not with elements times frames: a range of freshly keyed particles stores each once per frame it shows on. A seek that fails inside a run reports its own finding at its frame; browser errors and Vite's from the run keep no frame, since a run cannot tell which frame caused them.

**One browser.** A node's identity holds only within its page, and a run of frames costs little in one: the browser seeks, settles and probes up to 60 frames per call to the page, since a round trip costs more than a walk; 60 keeps a call of slow frames (100 ms on a thousand elements) well inside the capture timeout. Measured on a 16-core machine at load 5 (median of 7, wall time of the CLI): `reel inspect --range 0-59` 0.75 s against 0.70 s for `--at 30` on a 1920×1080 scene, 0.76 s against 0.75 s on a 640×360 one with 15 elements; 900 elements moving over 160 frames 5.5 s. At load 75–110 the probing of 60 frames took 650–1300 ms at a call per frame and 140–210 ms in one call, and a second browser lost.

## Files

Relative to the first version's tree. A file not listed keeps its role; `REMOVED` files go in the slice that replaces them. Slice R1 removed, with the old runtime, every file only its removed commands used (checks, media, diff, snapshot, watch, viewer, project tree, templates); a later slice that modifies one restores it from `main` before the R1 merge and ports it.

```
src/lib/index.ts                 NEW       the "reel" package entry: the sixteen names
src/lib/zoom.ts                  NEW       zoom: an object-view-box value from the whole frame to a region of the source
src/lib/caption.ts               NEW       caption: words grouped into captions, the one showing at a frame and its spoken word
src/lib/cue.ts                   NEW       cue: the frame a transcribed line speaks a word or phrase on
src/lib/read.ts                  NEW       read time and the count of words in it, shared by caption and line_too_brief
src/lib/reel.tsx                 NEW       <Reel>: stage, root frame store, Suspense boundary, length derivation
src/lib/clip.tsx                 NEW       <Clip>, <Montage>: placement, hiding, local frame, clip registry, timeline_invalid / timeline_cut
src/lib/transitions.ts           NEW       fade, slide, wipe
src/lib/motion.ts                NEW       the motion defaults (entrance, stagger, travel, transition, ease), appear, the fps and size they scale by
src/lib/frame.ts                 NEW       useFrame, useReel
src/lib/math.ts                  NEW       progress, lerp, ease, random
src/lib/jsx-dev-runtime.ts       NEW       JSX factory that stamps host elements with data-reel-src
src/lib/jsx-runtime.ts           NEW       React's production factory, re-exported: the React plugin and tsc expect it beside the development one
src/lib/client.ts                NEW       `reel/client`: global declarations of non-code imports (CSS; images, footage and sound from R5), loaded by the project's tsconfig
tsconfig.lib.json                NEW       emits the package's declarations into dist/types/
src/lib/timeline.ts              NEW       TimelineError (timeline_invalid), count checks, the marker that gives Reel and Clip their JSX line
src/runtime/index.ts             MODIFIED  loads the page's video, mounts it, exposes window.__reel (see Interfaces: Page contract)
src/runtime/seek.ts              MODIFIED  seek(frame): set the frame, render synchronously, position CSS animations, wait for Suspense
src/runtime/fit.ts               NEW       data-fit: the largest font size at which an element's text fits its box, after fonts load, through one rule of its own stylesheet; MIN_TEXT, the floor it shares with text_too_small
src/runtime/probe.ts             MODIFIED  walks one document; reads data-reel-src and the enclosing clip (removed in R1, back in R3)
src/runtime/media.ts, images.ts  MODIFIED  discovery over the whole tree at boot; clip instead of mount; #t=, muted; media_added_late
src/runtime/frames.ts            MODIFIED  frame arithmetic the page and CLI share: clip windows, capture samples, source time and frame of a medium at a frame, an animated image's frame, #t= parsing
src/runtime/animated.ts          NEW       animated <img>: frame times from the browser's decoder, each frame for the time since its clip's start, swapped in on every seek, in capture and the viewer
src/runtime/mount.ts, fonts.ts, scenes.ts, registry.ts, resolve.ts, protocol.ts   REMOVED
src/browser/server.ts            MODIFIED  mounts Vite's middleware; no module <style> routes; the Vite client stand-in; Vite's module errors as findings; extracted video frames from the cache; with R6 the preview's routes, vetted WebSocket upgrades and the live page's policy
src/browser/vite.ts              NEW       Vite server in middleware mode: config, JSX runtime, HMR on for preview only, React Refresh's preamble in its entry
src/project/config.ts            MODIFIED  finds the project by package.json; no reel.json; realDirectory, a directory in the project that is not a link; lists its videos and picks one by --video
src/project/init.ts, blocks.ts, files.ts   MODIFIED  new scaffold and its package.json (built in code: it holds a path and reel's versions), skill directory, npm install
src/project/tree.ts, add.ts, refs.ts, version.ts, lock.ts   REMOVED   (lock.ts moves to src/media/lock.ts in R5: frame extraction takes a lock, and from R8 `reel diff`'s base cache and images; refs.ts's work is done by lint's parsers in src/diff/edits.ts)
src/checks/types.ts              NEW       runs the TypeScript compiler; type_error findings
src/checks/lint/index.ts         MODIFIED  reads every script and stylesheet under src/ once; fonts and custom properties gathered across them and from imported package CSS
src/checks/lint/script.ts        MODIFIED  TSX via oxc-parser: clocks, timers, Math.random, media playback, URLs; inline style objects handed to style.ts
src/checks/lint/scope.ts         MODIFIED  names followed to globals, media elements and refs to them; types skipped
src/checks/lint/style.ts         MODIFIED  CSS files and inline style objects: transitions, undeclared fonts, url()
src/checks/lint/refs.ts          MODIFIED  external_url and missing_file: public/, the project, and URLs relative to the page
src/checks/lint/markup.ts        REMOVED
src/checks/assertions.ts         REMOVED
src/checks/findings.ts           MODIFIED  frames instead of time, clip, the catalog below; writes .reel/findings.json
src/checks/sample.ts, check.ts, layout.ts, contrast.ts, timing.ts, determinism.ts, text.ts   MODIFIED  frames; clips and JSX lines for modules and selectors
src/browser/session.ts           MODIFIED  Session.open: fresh views for the check's sweep (R4); capture as PNG or JPEG (`ImageFormat`)
src/snapshot/snapshot.ts → src/frames/frames.ts   MODIFIED  `reel frames`: overview, --at, --range, --cuts, --scene
src/snapshot/sheets.ts, inspect.ts → src/frames/   MODIFIED  labels in frames; no phone sheet; source lines (sheets.ts moved in R1, for `frames --at`)
src/snapshot/review.ts → src/frames/pick.ts   MODIFIED  which frames the overview and cut strips show, and tile labels; named for what it does now that no review step uses it
src/media/clips.ts, render/audio.ts, render/encode.ts   MODIFIED  placement by clip, in frames; render/audio.ts builds each track's filter chain for the mix and its analysis
src/audio/mix.ts                 NEW       the mix as the render hears it: tracks decoded through trackChain, summed, measured in blocks; voice_buried, mix_overload
src/audio/loudness.ts            NEW       BS.1770 K-weighting, momentary and gated integrated loudness over 100 ms blocks
src/audio/track.ts               NEW       one track's sound: decoded through trackChain, levelled to data-loudness, scaled by its gain
src/audio/voice.ts               NEW       isVoice: speech told from music and effects by pitch glide and pauses
src/media/video.ts               MODIFIED  extraction for the frames a command captures; frames served under /__reel/video/
src/media/ends.ts                NEW       media_ends_early: each <video>'s picture end against its clip's, from probed frame times
src/media/transitions.ts         NEW       transition_same_footage: a transition whose two sides show one video file at once
src/frames/footage.ts            NEW       `reel frames <file>`: a source file's sheet with a pixel grid in source pixels
src/frames/crop.ts               NEW       `reel frames --at --crop`: a frame's region clamped to the canvas, its capture scale and file name
src/frames/motion.ts             NEW       `reel inspect --range`: rows followed across frames, runs of equal values, moves for reading
src/browser/session.ts           MODIFIED  probeRun: seek, settle and probe a run of frames in one call to the page
src/frames/changes.ts            NEW       where a source file's picture changes: one low-resolution grey decode, frame differences, boxes
src/media/files.ts               NEW       the project file behind a medium's URL path, public/ first, as Vite serves it
src/media/lock.ts                MOVED     from src/project/lock.ts
src/diff/diff.ts, git.ts, base.ts, pair.ts   MODIFIED  `reel diff` (R8): clips instead of modules, frames instead of seconds; the base borrows node_modules/; images in .reel/diff/
src/diff/edits.ts                MODIFIED  which clips an edit touches: changed files through the reference graph lint's parsers read, in both trees
src/diff/content.ts              NEW       what a clip shows: the names its <Clip> element and what decides it use, followed by lexical scope to imports
src/diff/classify.ts             NEW       which changed cells of a sample an edit explains, and who owns them
src/diff/images.ts               NEW       the before/after images, published under a lock
src/checks/png.ts                MODIFIED  differingCells, back for `reel diff` (R8)
src/browser/pool.ts, server.ts   MODIFIED  cacheRoot (R8): a base tree's server serves footage from, and may serve files of, the working project it lives in
src/watch/watch.ts, deps.ts, check.ts   REMOVED
src/watch/viewer.ts, socket.ts → src/preview/   MODIFIED  viewer.ts: the viewer's routes, draft renders, the comments' endpoint, pushes findings.json, comments, compile errors and file changes; socket.ts: the WebSocket server
src/runtime/live.ts              MODIFIED  the live page: Date at 0, blocked URLs, hot updates, native <video> (LiveMedia)
src/viewer/hot.ts, mounts.ts     REMOVED   the bundler's HMR replaces hot.ts; clips.ts replaces mounts.ts
src/viewer/clips.ts              NEW       named clips for the timeline and comments
src/viewer/comments.ts           NEW       review comments: what one records, the viewer's copy posted to the server, the Markdown
src/viewer/annotate.ts           NEW       commenting on the stage: hover outline, breadcrumb, picks, quote, the comment box, numbered marks
src/viewer/comment-list.ts       NEW       the Comments tab: each comment with jump, edit, done or reopen, delete and undo; Clear all
src/preview/comments.ts          NEW       review comments on disk: .reel/comments.json and .reel/comments.md, and applying a change
src/cli/commands/comments.ts     NEW       reel comments: prints the open comments; --done marks them fixed
src/viewer/protocol.ts           NEW       URLs and messages the server and the viewer share
src/viewer/*                     MODIFIED  frames; timeline from clips; findings from the file; outlines by data-reel-src
src/cli/commands/check.ts        MODIFIED  (R6) records --scene in .reel/findings.json
src/guide/guide.ts               REMOVED
src/cli/commands/                MODIFIED  init, check, frames, inspect, preview, comments, render, audio, doctor, diff; add, lint, guide, watch, snapshot removed
src/cli/command.ts               NEW       defineCommand: one shape for a command's flags, help and result; the shared flag parsers
LICENSE                          NEW       MIT, the licence reel is published under
THIRD_PARTY_NOTICES.md           NEW       licences of third-party material reel ships: Lucide's, for the rocket paths in templates/skill/icons.md
templates/project/               MODIFIED  tsconfig.json, src/video.tsx, src/scenes/intro.tsx, src/scenes/end.tsx, src/styles.css
templates/bare/                  NEW       src/video.tsx (an empty <Montage>), src/styles.css: the scaffold of reel init --bare
templates/skill/                 NEW       SKILL.md and one file per topic
templates/blocks/AGENTS.md, gitignore   MODIFIED  the short block; the .gitignore block
templates/module/, templates/reel/, templates/config/, templates/guides/   REMOVED
test/fixtures/                   MODIFIED  React projects; each finding code keeps a fixture that yields it and one that does not
test/check.ts                    NEW       helpers of the check tests: reel check --json on a fixture or on written files, a fixture's expected lines
test/check-page.test.ts, check-cases.test.ts   NEW   split from check.test.ts so CI shards balance: what the page and compiler report; cases that once went wrong
test/fit.test.ts                 NEW       data-fit on fixture `fit`: findings, fitted sizes, the same sizes along two seek paths
test/videos.test.ts              NEW       several videos: check and render over all, --video, per-video outputs, the viewer's menu, on test/fixtures/two-videos/
test/skill.test.ts               NEW       the skill's examples pass reel check; findings.md lists the catalog; the router links every topic
test/evals/prompts/*.md          NEW       seven fixed requests a user would type, without reel's vocabulary; the sixth asks for a slide-like talk explainer, the case that came out a slideshow; the seventh, 7-footage, a screen recording timed to narration with a hold and a zoom (its recording made by test/evals/footage.ts)
test/evals/run.ts                NEW       per prompt: reel init in a temporary directory, Claude Code headless, then the runner's own check, frames and render; writes runs/<pass>/<prompt>/manifest.json
test/evals/hook.ts               NEW       loaded into the agent's Node processes (NODE_OPTIONS): logs every run of reel's CLI with its arguments, exit code and duration
test/evals/summary.ts            NEW       one Markdown table over all runs, with each render's still share and whether the source the agent wrote uses appear and transitions; run.ts keeps each run's scaffold as the baseline
test/evals/still.ts              NEW       the still share of an MP4: frames within 2 levels of the frame before, as FFmpeg decodes them
test/bench/project/              NEW       the render benchmark: a narrated 87 s product video with two screen recordings, a zoom, a push-in and a voice (see Rendering: Where a full render's time goes)
test/bench/setup.ts              NEW       copies the benchmark into a temporary directory with its footage and voice, and links reel in
```

## Delivery

The rewrite lands as slices R1–R8, one PR each. R1 removes the old runtime and every command that cannot run without it; each later slice brings its command back, ported. Nothing is released, so `main` may lack commands between slices. Each slice rewrites the plan sections it makes stale (marked "first version" below) in the same PR, and ends with `npm run check` passing.

| # | Slice | Verify |
|---|---|---|
| R1 | Library and render: `src/lib`, Vite serving, page contract, `seek(frame)`, `render`, `frames --at`. Measures every budget in Implementation: Vite serves the project | a two-clip fixture with a transition renders with the derived frame count; `--workers 1` and `--workers 4` capture byte-identical PNGs; the budget table filled in |
| R2 | Project: `init` scaffold and refresh, the short `AGENTS.md` block, an empty skill router, `doctor` | `reel init /tmp/p && cd /tmp/p && npx reel render`; `reel init` twice is a no-op |
| R3 | Eyes: `frames` (overview, `--range`, `--cuts`, `--scene`), `inspect` with source lines | `inspect` on a fixture names each element's file and line; sheets carry frame labels |
| R4 | Checks: types, lint on TSX and CSS, determinism, the measured checks, `findings.json` | each finding code's fixture yields it, with a frame span, and its clean twin does not |
| R5 | Media and audio: native tags in clips, `#t=`, `muted`, `media_added_late`, the mix | a video fixture's frame matches FFmpeg's; the MP4 has audio at the right frames |
| R6 | Preview: viewer on the new page, HMR, timeline from clips, findings from the file | a save is on screen in under 200 ms at the same frame; a `reel check` run fills the panel |
| R7 | Skill content and evals: every topic file; `test/evals/` | seven prompts run by a headless agent from a fresh `reel init`; tokens, wall time, command count and final `reel check` findings recorded per run |
| R8 | `reel diff`, ported | in a git fixture, editing one scene yields only `expected_change` in its clip |

## Context for the implementer

The agent is given a task such as "make a 20-second launch video for X" in a fresh project. It reads the short `AGENTS.md` block and the skill's router, writes `src/video.tsx` and a file per scene, runs `reel check`, fixes what it reports, runs `reel frames` once to look, and stops. It opens a topic file only when the task needs it (footage, a font, narration). It renders when the user asks. The user may have `reel preview` open and steer in plain language, or point it at the review comments the viewer writes to `.reel/comments.md`.

Design for that agent:
- Whatever it is likely to write should work. Where a mistake cannot be made to work, it must fail in `reel check` with a `fix` that names the change, not at render.
- Keep output small: text mode prints only findings; a clean check is one line.
- Several agents can work at once, one scene file each; only `src/video.tsx` is shared.

The measure of success is the evals of slice R7: fewer tokens, fewer commands and fewer failed commands per finished video than the first version needed, with no `error` finding at the end.

**How the evals run** (slice R7, `test/evals/`). `node test/evals/run.ts --pass <name>` builds reel, then per prompt runs `reel init` in a new temporary directory and Claude Code headless in it: `claude -p <prompt> --output-format stream-json --verbose --setting-sources project --strict-mcp-config --no-session-persistence --permission-mode auto --permission-prompts none`. Project settings only, so the user's own instructions, memory and MCP servers stay out; the agent sees the project's `AGENTS.md` block and reaches the skill through it. `auto`, not `bypassPermissions`: a managed policy can disable bypass, and `--allowedTools Bash` did not stop Bash from asking (Claude Code 2.1.332). A run is stopped after 20 minutes. Commands are counted by `hook.ts`, loaded into every Node process of the agent through `NODE_OPTIONS`, which logs each run of reel's CLI however it was started; a log in `node_modules/.bin` would be lost when the agent runs `npm install`. After the agent stops, the runner runs `check`, `frames` and `render` itself, so every run ends with the same evidence. It also records the render's still share (`still.ts`: the share of frames within 2 levels of the frame before, decoded by FFmpeg at 480×270 in grey, so a change to `reel check` does not move it) and `summary.ts` reports whether the source the agent wrote or changed (a scaffold file left as `reel init` wrote it does not count) calls `appear` and gives a clip an `enter`: later changes to the skill are measured by them. Runs are written to `test/evals/runs/` (ignored by git and by `tsc`).

## Follow-ups

- **`reel diff`:** kept, ported last (R8), and named only in a skill topic. Worth more attention if the evals show agents changing frames they did not mean to; then the first refinement is `src/video.tsx` edits, which today make every clip written there edited: comparing each `<Clip>` element's text between the trees would edit only the clips whose element changed.
- **Checking on save in the preview:** worth doing if users want findings without asking the agent to run `reel check`.
- **Motion assertions (`expect`):** worth restoring as a prop-free helper if agents ask for a way to pin timing.
- **Storyboard as tests** and **reference matching:** as before.
- **`data-loudness` in the viewer:** the viewer's server would measure each levelled track as the render does and send its gain; its element volume caps at 1, so a gain above 0 dB would need Web Audio. Worth doing if users judge levels in the preview.

## Open questions

None.
