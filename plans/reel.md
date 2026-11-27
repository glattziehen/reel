# reel: an agent video harness

A minimal framework for coding agents to make videos from HTML. HyperFrames (heygen-com/hyperframes) proved the approach: a page whose visible state is a pure function of time *t*, captured frame by frame and encoded to MP4. But it bundles a human editor, telemetry, style presets, a block registry and paid media services. `reel` keeps only what makes an agent produce good video: a strict seekable contract, composable modules that several agents can build in parallel, fast deterministic rendering, and machine-readable checks and snapshots that let the agent see and fix its own mistakes. We reimplement from first principles and do not copy HyperFrames code; it is a reference for which problems are real, not for how to solve them. Out of scope: visual editors, style guidance, asset catalogs, hosted rendering, and any command that searches, downloads or synthesises assets; guides tell the agent where to get the few kinds of asset a video needs (see Agent surface: Assets come from named sources, through guides). The repository is private for now.

## Scope

`reel` is a set of components around one contract. The core eight are what HyperFrames shows an agent needs; the five extra services go beyond it to tighten the agent's feedback loop.

### Ship eight core components

**Chosen:** the first version includes:

| # | Component | Purpose |
|---|---|---|
| 1 | Contract | Every module exposes `seek(t)` and `duration`; everything visible is a function of *t*. See Authoring model. |
| 2 | Renderer | Headless browser seeks each frame, screenshots it, pipes frames to FFmpeg. See Rendering. |
| 3 | Audio | `<audio>` tags with start times, mixed by FFmpeg, not captured from the browser. |
| 4 | Static lint | Rules against non-determinism and known authoring mistakes, each with a fix hint. See Checks. |
| 5 | Layout check | Seeks a sample grid and measures geometry in the page: overflow, clipping, overlap, occlusion, safe zones, minimum text size, contrast. |
| 6 | Timing check | Read time per text line, dead stretches, empty first frame. |
| 7 | Snapshot | Frames at chosen times, ranges, and contact sheets including strips across cuts. The agent's eyes. |
| 8 | Agent instructions | A generated `AGENTS.md` in each project. See Project lifecycle. |

**Rejected:** HyperFrames' visual editor, telemetry, style presets, block registry, media generation, cloud rendering, and the editability rules that exist only for the editor.

**Why:**
- These close the agent's feedback loop; the rest serves humans or HeyGen's business.

### Add five services beyond HyperFrames

**Chosen:**

| Service | Command (provisional) | What it gives the agent |
|---|---|---|
| Text frame dump | `reel inspect --at <t>` | A compact text description of frame *t*: each visible element's id, text, rect, opacity, stacking order. Cheaper and more exact than reading a screenshot. |
| Watch mode and live viewer | `reel watch` | Keeps a warm browser, re-checks changed modules on every save in under a second, and serves a live browser viewer of the current state for the user. See Agent surface. |
| Visual diff between edits | `reel diff` | Compares current frames with those at a git revision; flags changes outside the modules being edited. See Checks: `reel diff` compares against a git revision. |
| Audio timing data | `reel audio` | Beat times and word timestamps as JSON, from local tools only, so the agent aligns cuts and captions to sound. See Audio. |
| Fresh-eyes review | `reel guide review` | Prints a reviewer brief the authoring agent hands to a subagent of its own, with the `snapshot --review` sheets, so a separate agent critiques the video without the author's bias. |

**Rejected:** storyboard-as-tests and reference matching for v1 (see Follow-ups).

**Why:**
- User's selection. Text dump and diff give exact, cheap signals; watch mode shortens the loop; audio timing and fresh-eyes review cover sound sync and self-review bias.

### Reimplement, do not copy

**Chosen:** write all code from scratch. Read HyperFrames to learn which failure modes matter (its lint rules in `packages/lint/src/rules`, layout finding codes in `packages/cli/src/commands/layout-audit.browser.js`), then design simpler mechanisms.

**Rejected:** forking or vendoring HyperFrames packages.

**Why:**
- The user wants a simpler, cleaner design; HyperFrames' code is shaped by its editor and by edge cases we may not need.

## Authoring model

A video is a tree of modules. Each module is a directory with markup, styles and a timeline; it declares its own duration and exposes `seek(t)` in its own local time. A parent mounts children, places them in time with a sequence, and its own `seek(t)` forwards `t − start` to whichever children are active. The root module is the video. Because every node has the same shape, any module can be checked, snapshotted and rendered on its own, and agents can build sibling modules in parallel without touching each other's files.

### The contract is `seek(t)`, with a helper for GSAP and CSS animations

**Chosen:** every module resolves to a seekable `{ duration: number, seek(t: number): Promise<void> }`. A module's `scene.js` exports `{ duration, build(ctx) }`. `build` either adds tweens to a paused GSAP timeline (`ctx.tl`, created with `ctx.gsap`) that `reel` wraps into `seek`, or returns `{ seek }` (canvas, Three.js, hand-written code), which `reel` calls after seeking the timeline, so HTML over a canvas can still be tweened (agents writing canvas chapters in the dogfood run all expected that). The timeline is played to its end and back to 0 once after `build`: GSAP does not render a paused timeline seeked to the time it is at, so a `set()` at 0 did not show on a page whose first frame was 0, and the pass records every tween's start values in timeline order. Either way the module gets `ctx.root`. The wrapper also seeks all CSS and Web Animations inside the module (`shadowRoot.getAnimations()` per module, paused, `currentTime` set). A custom `seek` must draw the final state for *t* before it resolves and must not wait for `requestAnimationFrame`: the clock is frozen, and only the harness advances frames. The root page exposes the root module as `window.__reel = { duration, fps, seek }` for the renderer.

**Rejected:**
- A pure `render(t)` function: transparent and simple, but the agent hand-writes easing and the motion looks mechanical.
- Requiring GSAP: needless lock-in; canvas, Three.js and hand-written code return their own `seek` from `build`.
- A bare top-level seekable export: it would get no shadow root, so it could not find its own DOM.

**Why:**
- Agents know GSAP well; the tween vocabulary produces better motion.
- One async function is the smallest contract that covers every runtime, including ones that load assets or compile shaders before drawing.

### GSAP is bundled into the runtime

**Chosen:** the runtime bundles one pinned GSAP version and hands it to modules as `ctx.gsap`. Modules never load GSAP themselves; lint flags any `<script>` or import that does.

**Rejected:** each module loads GSAP from a CDN or a vendored file: authors could pick versions and plugins, but it brings back "loaded twice", "plugin missing" and network-at-render mistakes.

**Why:**
- No network at render, one version across all modules, nothing for the agent to get wrong.

**Revisit when:** a module needs a GSAP plugin the bundle lacks; add it to the bundle rather than per module.

### Imports are relative ESM; libraries are vendored

**Chosen:** `scene.js` is a browser ES module loaded without a bundler. It may import project files by relative path only. Third-party libraries are vendored as ESM files under `vendor/` at the project root (user-owned). Lint skips `vendor/`. A bare specifier (`import "three"`) is a lint error (`bare_import`). Randomness comes from `ctx.random`, a generator seeded by the module's path; `Math.random` is banned outright.

**Rejected:** bundling each module's imports from `node_modules`: convenient, but adds a build step and a second place for versions to drift.

**Why:**
- No network and no build between a save and a frame.

### A module is a directory with `scene.html` and `scene.js`

**Chosen:** a module directory holds `scene.html` (markup and `<style>`) and `scene.js` (the seekable or `{ duration, build }`). Asset paths resolve relative to the module directory. A module may mount child modules, so chapters can contain scenes.

A shadow root has no base URL of its own, and Chromium ignores the `baseURL` option of a constructed `CSSStyleSheet` (checked in slice 1: its `url()`s resolved against the page). So `mountModule` parses `scene.html` into an inert `<template>` and, before inserting it:
- rewrites the `src`, `href`, `poster`, `data` and `xlink:href` attributes against the module's directory, and `srcset` by the HTML standard's candidate grammar;
- rewrites `url()` in `style` attributes from the browser's canonical serialization of each declaration, so case, quoting, escapes and strings are the browser's to parse; custom properties keep their raw text and are not rewritten;
- replaces each `<style>` with a `<link>` to `.reel-style-<sha1>.css` in the module's directory, where the SHA-1 of the style's text is computed in the page. The server finds that text by parsing the directory's `scene.html` with parse5 on the first request for it, once per server, and serves it only from a directory whose `scene.html` holds it, so a URL answers the same whatever other directories were read first; slice 2 replaced a `POST` per style per worker with this. The browser resolves its `url()` and `@import` natively, and the cascade order is unchanged.

Fragment-only references (`#id`, `url(#id)`) stay as written. Mounting waits for every stylesheet in the shadow root, imports included, before `build()` runs. The page has no `<base>`. URLs that `scene.js` builds at run time must be resolved explicitly, with `new URL(path, import.meta.url)`; a bare relative path resolves against the page and fails the same way in every module.

**Rejected:**
- A single `index.html` with ordinary JS and CSS files: no isolation or standalone checking; does not scale to large projects or parallel agents.
- Each module a complete HTML page embedded in an iframe: perfect isolation and free standalone pages, but transitions across modules, layout checks across frames and shared fonts get hard, and many iframes are slow.

**Why:**
- User requirement: large projects and parallel work by several agents, each owning a directory.

### `reel.json` marks the project root; the root is an ordinary module

**Chosen:** the project root holds `reel.json` next to the root module's `scene.html` and `scene.js`; that root module is the video. Parents mount children with `<reel-scene src="chapters/01-hook">` and order them inside `<reel-sequence>`.

```json
{ "width": 1920, "height": 1080, "fps": 30, "shared": ["shared/tokens.css"] }
```

`shared` lists stylesheets loaded for every module, including `@font-face` rules (hoisted to the document). The runtime adds each one as a `<link rel="stylesheet">` to the document (for `@font-face` and `:root` tokens) and to every module's shadow root, ahead of the module's own styles, so `url()` and `@import` resolve against the stylesheet. The browser requests each file once for the document and once per shadow root.

`reel init` scaffolds the root as a `<reel-sequence>` holding one chapter, `chapters/01-intro`, with no declared `duration`, so chapters added with `reel add` lengthen the video.

**Rejected:** a separate `index.html` entry page: the root would differ from other modules, and commands would behave differently at the top level.

**Why:**
- Every command works the same at every level of the tree.

### A module run alone uses the project's settings

**Chosen:** every command run on a submodule walks up to the nearest `reel.json` and uses its viewport, fps and `shared` styles, with the module's local time starting at 0. `ctx.random` is seeded by the module's project-relative path, so it draws the same numbers alone and mounted. `reel snapshot <module> --in-parent` instead renders the module where it sits in its parent, so transition seams are visible.

**Rejected:** fully self-contained modules that declare their own viewport and styles: portable, but settings duplicate and drift apart when agents work in parallel.

**Why:**
- A chapter looks the same alone as in the full video. CSS custom properties inherit across shadow boundaries, so shared tokens on `:root` reach every module without extra plumbing.

### Isolate modules with Shadow DOM

**Chosen:** each mounted module lives in its own shadow root, so two modules can both style `.title` without collision. `@font-face` rules are hoisted to the document: Chromium ignores them inside a shadow root (checked in slice 2). Shared stylesheets are already linked into the document. For a module's own stylesheets and their `@import`s, `src/runtime/fonts.ts` copies each `@font-face` rule, with its URLs made absolute against the stylesheet, into one document-level adopted stylesheet. Each copy keeps the conditions around it: enclosing `@media` and `@supports` blocks, and the media and supports conditions of the `@import` that brought its sheet in. Modules mount in parallel, so the copies are kept in module-tree order (a module before its children, siblings in document order), then source order; a rule several mounts declare keeps its latest place. The face that wins a family is the one that would win with every module's rules in one document in that order, on every load, whichever stylesheet arrives first. Font family names are therefore global to the project. `build(ctx)` receives `ctx.root` (the shadow root) and `ctx.q`, a selector scoped to it (`gsap.utils.selector(shadowRoot)`).

**Rejected:**
- CSS `@scope`: isolation depends on every module wrapping its styles correctly.
- A naming convention: relies on agent discipline; collisions show up only at render.

**Why:**
- The browser enforces isolation, which parallel agents cannot break.

**Constraint:**
- `gsap.utils.selector` accepts any object with `querySelectorAll`, so a `ShadowRoot` works as scope (verified in Chromium in slice 1: it returns only the shadow root's matches).
- `shadowRoot.getAnimations()` returns the CSS and Web Animations inside that root only; `document.getAnimations()` does not include them (verified in slice 1). The seek wrapper therefore positions each module's animations through its own root.
- Document-level DOM queries stop at shadow hosts. The layout audit and `inspect` must walk shadow roots and use `shadowRoot.elementFromPoint` for occlusion.

### Children play back to back in a sequence

**Chosen:** a parent places children in a sequence element that plays them back to back by their declared `duration`. A child may set `overlap` (seconds shared with the previous child, for transitions) or an explicit `start` that overrides its slot. The parent's duration defaults to the sequence's end.

How it works (slice 2):
- A `<reel-scene>` belongs to its nearest `<reel-sequence>` ancestor in the same module. One outside any sequence starts at its `start`, or 0. A module may hold several sequences; each times its children from 0.
- **Every boundary is a whole frame.** A module occupies exactly the frames it renders alone: those with *n* / fps in [0, `duration`), at least one (`framesOf` in `src/runtime/frames.ts`, which `reel render` also uses). A duration that is not a whole number of frames therefore rounds up to whole frames: the module keeps its last, partial frame. Placement is in integer frames, computed once at mount: a child without `start` starts on the frame where the previous child of its sequence ends, minus `overlap` converted to frames the same way (the first frame at or after it); `start` becomes the first frame at or after it. A child is active on parent frames `startFrame ≤ n < startFrame + frames`, so at a cut exactly one neighbour shows, and the next child's first frame is the previous child's end frame. A parent that omits `duration` lasts until its last child's end frame, over all its sequences; a declared `duration` wins, even if it cuts a child short. A module with neither is `scene_export_invalid`.
- **Local time.** On the frame grid, parent frame *m* is child frame *m* − `startFrame`, and the child seeks to exactly (*m* − `startFrame`) / fps, the time it gets when rendered alone; a subtraction of seconds would round differently. *t* is on the grid only when it equals *m* / fps exactly, as the renderer computes it; no tolerance, so a time just before a cut is not taken for the cut. Off the grid (a viewer playing in real time), the child shows while *t* lies in [`startFrame` / fps, (`startFrame` + frames) / fps), both bounds computed as the grid computes them, so neighbours at a cut share one bound and exactly one shows; its local time is *t* − `startFrame` / fps.
- `overlap` on the first child of a sequence, or one longer than the previous child's frames, is `module_markup_invalid`. The overlap a module reports (see Page contract) is the frames its window actually shares with the previous sibling's, so it is also right for a child placed by `start`.
- **Hiding.** An inactive child is not seeked, and the runtime enables a constructed stylesheet adopted into the child's own shadow root: `:host(:is(*, #r#e#e#l#h#i#d#d#e#n)) { display: none !important }`. Important declarations from the inner tree beat any rule or inline style from the parent's tree, and ten ids of specificity beat the module's own `:host` rules, so ordinary authored styles cannot keep an inactive module visible; the authored `display` is never written, so it applies again when the sheet is disabled. Nothing outside the module can beat its own important `:host` rules (inner-tree importance wins, checked in Chromium), and an important `:host` `display` inside `@layer`, or a module that replaces `root.adoptedStyleSheets`, beats the sheet. So the runtime puts the sheet back last among the adopted sheets whenever it hides a module, and once per mount, after `build()`, hides the module and checks that its host computes to `display: none`; if not, the mount fails with `runtime_error` in the module's `scene.html`, saying its styles keep `reel` from hiding it. A hidden module costs no layout, paint or seek time; when it shows again its `seek` draws the state for *t* from scratch. The parent seeks its own timeline first, then its active children, so a parent may tween the `<reel-scene>` hosts (for example to cross-fade in an overlap).
- **Animations on a host run on the parent's clock.** Chromium reports a CSS animation on a module's host element from the parent's shadow root, whichever tree declared it. So a module must not animate its own `:host`; it animates a wrapper element inside it, as `templates/module/` shows. Animations a parent puts on a child's host belong to the parent and run on parent time, which is what a parent-authored transition wants. Lint flags `:host` animations (`host_animation`, slice 4).
- Every module's shadow root starts with defaults it can override with its own rules: `:host { display: block; position: absolute; inset: 0 }` and the same for `reel-sequence`. Children therefore stack on the parent's whole box, later ones on top. Defaults are set from inside the child, not by the parent: rules from the parent's tree on the host would beat the child's own `:host` rules.
- **A module alone mounts as in a parent.** The page mounts the rendered module on a `<reel-scene>` host inside the fixed-size `#reel-stage`, exactly as a parent with default styles would. The promise is: a module rendered alone gives the same pixels as in its parent, given the same composition context. A transparent module shows its parent's background when mounted and the page's default background alone; parent rules on its host (size, transform, opacity, inherited font and colour) apply only when mounted.
- Children start loading as soon as the parent's markup is parsed, in parallel and to any depth, without waiting for the parent's styles. Each builds before its parent, so the parent's `build` sees its children mounted. A module's `build` waits for its own and every ancestor's stylesheets, because styles inherited through the host change its layout.
- `<reel-scene>` and `<reel-sequence>` are not registered with `customElements`: `mountModule` finds and mounts them, so mount order and errors stay under the runtime's control.
- **One set of markup rules.** The runtime reads `<reel-scene>`s from the DOM; `src/project/tree.ts` reads them with parse5, which implements the same HTML standard parser, as a `<template>` fragment with scripting disabled, as Chromium parses a template's markup. Both describe each scene the same way and check it with `checkScenes` in `src/runtime/scenes.ts`, so they report the same codes, and a test runs awkward markup through both. A `<reel-scene>` must not sit inside another `<reel-scene>` (what `<reel-scene src="a" />` does to the next scene; a lone self-closed scene is harmless and accepted), nor have an `<svg>` or `<math>` ancestor (HTML inside `<foreignObject>` included), nor sit inside `<select>`: Chromium keeps it there, while parse5 follows older parsing rules and drops it, so the static tree parses each `<select>`'s source on its own to find it. A `scene.html` or `scene.js` that is not a file (a directory) is missing on both sides, as the server answers 404. `src` is a directory relative to the parent module, or to the project root when it starts with `/`; it may not be empty or leave the project, lexically or through a symlink (one real-path check, `src/project/paths.ts`, serves the server, the static tree and `reel add`; the server answers 403 for a path that leaves the project). A module that mounts itself or an ancestor, the root included, is `module_cycle`.
- **Errors name the module.** Every finding from a module failure carries the module's file: `missing_file` for a child without `scene.html` (in the parent's `scene.html`) or without `scene.js` (as that `scene.js`); `module_markup_invalid` and `module_cycle` in the parent's `scene.html`; `scene_export_invalid` in the module's `scene.js`; `runtime_error` in the module's `scene.js` when its `build` or `seek` throws (with the time, for a seek), and in its `scene.html` for anything else that stops it mounting. The static tree also gives the `<reel-scene>` line; it cannot check durations.

**Rejected:** explicit start times on every child: one agent lengthening chapter 2 would force edits to every later chapter.

**Why:**
- Keeps parallel agents independent: a module's length is its own business.

## Project lifecycle

`reel init` creates a project; refreshing an existing project with a newer `reel` must be safe to repeat and must never overwrite the user's own work. The agent instructions ship inside the project, not as an installed skill.

### Agent instructions are a generated `AGENTS.md`, not a skill

**Chosen:** `reel init` writes the agent instructions into the marked block of the project's `AGENTS.md` (see Project lifecycle: Files have one of three owners). Nothing is installed into the user's coding agent.

**Rejected:**
- A skill installed into the agent, or printed by `reel skill`: it stays in the user's agent setup between the rare occasions they make a video, and must be installed per agent.

**Why:**
- User requirement: the user's agent setup stays untouched; any agent opening the project finds the instructions.

### Instructions teach only verifiable rules

**Chosen:** `AGENTS.md` covers the contract, every command, the work loop, how to read findings, patterns for modules and parallel work, and only those craft rules that a check enforces or that follow from how rendering works (animate transforms, not `top`/`left`; read time ≥ 0.5 s + 0.3 s per word; stay inside safe zones). Each rule names the finding code that enforces it.

The block is loaded into the agent's context in every session, so reference material an agent needs only when a finding puzzles it lives behind a command: `reel guide findings` prints the whole finding catalog (`templates/guides/findings.md`; a test keeps its codes equal to the catalog below). The block keeps the severities, the opt-out attributes and the codes its rules name. The same holds for assets: the block carries only a pointer to `reel guide` and the two rules that apply whether or not a guide is opened (see Agent surface: Assets come from named sources, through guides). The block's source is `templates/blocks/AGENTS.md`; `__version__` and `__gsap__` are filled in by `reel init`.

**Rejected:** motion-craft guidance on easing, pacing and avoiding generic motion: better films out of the box, but it is the taste layer this project drops.

**Why:**
- Every rule the agent reads, it can verify with a command.

### `reel init` is idempotent and is also the refresh command

**Chosen:** `reel init [dir]` scaffolds a project in an empty directory. In an existing project it refreshes what `reel` ships and creates whatever is missing. It always prints what it changed (`--json`: a list of `{ path, action: "created" | "updated" | "unchanged" }`). After upgrading `reel`, the user or agent runs `reel init` again.

**Rejected:** a separate `reel update`: makes intent explicit, but duplicates most of the logic and lets the agent pick the wrong command.

**Why:**
- User requirement: projects outlive `reel` versions; refreshing must be safe to repeat.
- One rule to learn: "run `reel init` after upgrading".

### Files have one of three owners

**Chosen:**

| Tier | Files | On refresh |
|---|---|---|
| reel-owned | everything under `.reel/` that `reel` ships, e.g. `.reel/types.d.ts` (types for `scene.js` and `expect`) | Replaced. Each file starts with a "generated by reel, do not edit" header. |
| Shared | `AGENTS.md`, `.gitignore` | Only the marked block is rewritten: `<!-- reel:begin vX.Y.Z -->` … `<!-- reel:end -->` (`# reel:begin` / `# reel:end` in `.gitignore`). Content outside it is preserved; an existing file without a block gains one at the end. |
| User-owned | `reel.json`, `jsconfig.json`, every `scene.html` and `scene.js`, `shared/tokens.css`, `shared/fonts/`, `assets/` (including `assets/CREDITS.md`), `vendor/` | Created once if missing; never modified. `assets/CREDITS.md` is created by the agent with its first fetched asset, never by `reel`. |

`reel.json` records `"reel": "<version>"`, the version that last ran `reel init`. `reel init` updates only that field in `reel.json`. When the CLI is newer, `reel check` reports an `info` finding suggesting `reel init`.

`.reel/` also holds `.reel/cache/` (extracted video frames; `reel diff`'s base trees and their frames in `.reel/cache/rev/`; the viewer's draft renders in `.reel/cache/drafts/`) and `.reel/snapshots/` (what `reel snapshot` writes by default, and `reel diff`'s before/after images). The `.gitignore` block ignores `.reel/*` except `.reel/types.d.ts`, so whatever a later slice writes there at run time is covered too, plus the lock and temporary files an interrupted `reel add` or `reel init` can leave next to a file (`*.reel-lock`, `*.reel-lock.*`, `*.reel-*.tmp`).

How a refresh behaves (slice 9; `src/project/init.ts`):
- **Every check runs before the first write.** A run that refuses for any file changes nothing and lists every problem (exit 2). Files are written atomically (a temporary file, then a rename, or a hard link for a new file, so a file that appeared meanwhile is never overwritten), and `reel.json`'s version is written last, so a project whose `reel.json` names a version was refreshed by it in full. An interrupted run is finished by running again.
- **A no-op writes nothing.** A file whose new bytes equal its current bytes is `unchanged` and is not touched, so its modification time stays. Text mode prints only created and updated files, or `up to date: N files unchanged`.
- **Markers are whole lines**, surrounding whitespace aside, so prose that quotes one does not count. Exactly one begin marker followed by one end marker is a block; reel rewrites those lines and the lines between, including any edits made inside. Any other combination (a begin without an end, two blocks, an end before the begin) is refused, naming the marker lines: reel cannot tell where its text ends, and guessing could delete the user's. The block takes the file's line ending (that of its first line break); bytes outside it, a missing final newline included, are kept. A block appended to a file is separated from its content by a blank line.
- **A reel-owned file without the header** (`// Generated by reel`) is not reel's: init refuses and asks the user to delete it. One with the header is replaced even if edited.
- **`reel.json`** must parse as a valid config, or init refuses, as every command does. Only the `"reel"` value's characters change; a file without the field gets it as the first member, copying the first member's indentation and colon spacing. A project recorded by a newer `reel` than the one running is refused: an older init would write older instructions over newer ones.
- **Scaffold content is created only in a new project.** In a directory without `reel.json`, init creates `reel.json`, the managed files and the example scaffold (root module, `chapters/01-intro`, `shared/tokens.css`), keeping any file that already exists; a non-empty directory is fine, since nothing is overwritten. A refresh creates only missing managed files (`.reel/types.d.ts`, the blocks, `jsconfig.json`) and never the example scaffold, so a chapter the user deleted stays deleted.
- **A directory inside a project** (an ancestor holds `reel.json`) is refused with the command that refreshes the enclosing project: a nested `reel.json` would make commands below it find the wrong root.
- **A path taken by something else**, a directory where a file goes or a file where a directory goes, is refused. A symlinked shared file is written through the link.

`reel.json` newer than the CLI: `reel init` refuses (above), and checks report `cli_outdated` (warning), since findings from an older CLI may miss what the newer one checks. A `reel.json` without a `"reel"` field, or with one that is not a semantic version, yields neither finding. `versionFinding` in `src/project/version.ts` gives both; `reel lint` and `reel check` report it after their other findings. `inspect`, `snapshot` and `render` do not: their findings describe frames, and a lifecycle note repeated on every call there would be noise.

**Rejected:** a three-way merge on every file: could update scaffolding the user changed, but produces conflicts an agent must resolve.

**Why:**
- No conflicts by construction: `reel` never edits content it does not own.

### Types for `scene.js` come from a generated `.reel/types.d.ts` and a user-owned `jsconfig.json`

**Chosen:** `.reel/types.d.ts` declares a global namespace `reel` (`reel.Scene`, `reel.SceneContext`, `reel.CustomSeek`, `reel.Assertion`), and `jsconfig.json`, user-owned, includes it with every `.js` file. Scaffolded and added `scene.js` files start with `/** @type {reel.Scene} */`, which needs no path, so it is the same at every depth. Editors show completions and hovers; `// @ts-check` in a file opts into checking. `ctx.gsap` and `ctx.tl` are typed `any`, with the bundled GSAP version in their doc comment: GSAP's types are 230 KB in 30 files that declare plugins the runtime does not bundle, and a hand-written subset would reject valid calls and drift from GSAP. `test/scene-types.ts` is a type-level test (`tsc --noEmit`) that the generated types equal the runtime's in `src/runtime/mount.ts`, apart from `gsap` and `tl`. `Assertion` has no runtime counterpart: `src/checks/assertions.ts` uses the generated `reel.Assertion` itself.

**Rejected:**
- A JSDoc `import("../../.reel/types")` in each `scene.js`: no extra file, but the path depends on the module's depth, and agents writing a module by hand get it wrong.
- `jsconfig.json` as reel-owned: users tune compiler options, and the file lives outside `.reel/`.

### Only `AGENTS.md`

**Chosen:** `reel init` maintains `AGENTS.md` only.

**Rejected:** also writing a `CLAUDE.md` that imports `AGENTS.md`: user decision; keep the footprint to one instructions file.

**Constraint:** agents that read only their own file (Claude Code reads `CLAUDE.md`) need the user to point them at `AGENTS.md`.

## Audio

Music, voice and effects are `<audio>` tags with start times, mixed by FFmpeg at render. `reel audio` gives the agent timing data to align with, and a file's duration, peak (time and dBFS of its loudest sample, which is where a one-shot effect hits) and integrated loudness in LUFS, so the agent places and levels an effect without hand-written FFmpeg filters. `peak` and `loudness` are absent for silence; a clip shorter than the loudness meter's windows is measured over several plays.

### Beats in-house, word timestamps via optional whisper.cpp

**Chosen:**
- Beats: FFmpeg decodes to raw PCM; `reel` detects onsets and estimates tempo itself. No extra dependency.
- Video sound: a `<video data-audio>` contributes its audio track, trimmed by `data-offset`, to the mix.
- Word timestamps: whisper.cpp's `whisper-cli` when on `PATH`, using `-ojf` (`--output-json-full`, token-level timestamps) with `-ml 1 -sow` (one word per segment), `-np` and `-of` into a temporary directory. Flags verified against `examples/cli/cli.cpp` in `ggml-org/whisper.cpp` (latest release v1.9.6). When it is missing, `reel audio` returns an `info` finding saying word timestamps are unavailable.

**Beat method** (`src/audio/beats.ts`), the simplest that met the bar on test material:
- FFmpeg decodes the first audio stream to mono 22.05 kHz float PCM on a pipe.
- Onset envelope: spectral flux over 40 mel bands (512-sample Hann window, 128-sample hop, 5.8 ms), on `log(1 + 10·x)` of band magnitudes scaled by the file's peak; minus its local mean over ±0.25 s. Mel bands, not FFT bins, so broadband hi-hats do not outweigh kicks; mild compression, so a hi-hat stays weaker than a kick.
- Tempo: autocorrelation of the envelope over 60–200 BPM. The fastest strong peak (≥ 0.5 of the strongest) is the pulse, since steady material correlates equally at every multiple of it. If every other tracked beat is under half as strong as both its neighbours, the tracker is on off-beats and the period doubles. No pulse (peak below 0.15 of lag 0: silence, noise, speech) gives `beats: []` and no `tempo`.
- Beats: dynamic programming over the envelope (Ellis 2007), penalising intervals that deviate from the period; beats at either end that land on no onset are dropped. `tempo` is fitted to the beat times.
- Tempos outside 60–200 BPM are reported at their double or half.

**Words** (`src/audio/words.ts`): FFmpeg converts the input to the 16 kHz mono WAV whisper.cpp reads, so any format FFmpeg decodes works. Each non-empty segment is one word, `{ text, t0, t1 }` from its `text` (trimmed, punctuation kept) and `offsets` (ms). The model's non-speech annotations (`[BLANK_AUDIO]`, `(upbeat music)`) are dropped.

**Model:** whisper.cpp needs a ggml model file, which `reel` does not ship or download. `reel audio --model <path>` names it; otherwise the `REEL_WHISPER_MODEL` environment variable. `whisper-cli` on `PATH` without a model is the same `info` finding, naming both. A model path that does not exist is exit 2.

**Rejected:** requiring Python tools such as aubio or faster-whisper: better beat detection, but a second runtime.

**Cost:** rougher beat detection than dedicated libraries.

### The mix: placed by mount, summed, AAC in the MP4

**Chosen** (slice 6, `src/render/audio.ts`, `src/media/clips.ts`):
- **Placement.** Every `<audio src data-start data-volume>` and `<video data-audio>` of every mount, from `window.__reel.media`. An `<audio>` starts at its mount's `start` plus `data-start`, exactly, from the start of its file. A video's sound starts with its first frame (the first module frame at or after `data-start`), from `data-offset` into the source, so sound and picture agree. Each track is cut where its mount stops being visible: its own end, cut by its ancestors'. A module mounted twice plays its audio twice. `data-volume` is a linear gain, default 1.
- **`--range a,b`** moves the mix's origin to the range's first frame: a track that started earlier starts at 0 from the matching point of its file, and everything ends with the last frame. The soundtrack is padded or trimmed to exactly the video's length.
- **A module rendered alone** plays its own and its descendants' audio from its own time 0, as its pictures do; music placed by a parent is not part of it. The same rule as pixels: a module alone renders what it contains.
- **Mixing.** One FFmpeg pass with the concat of the video segments: each track is read with an input seek and duration; `aresample=async=1:first_pts=0` turns its timestamps into samples, so a sound stream that starts after its container's start (the origin the video frames use) or has gaps gets silence there; then it is converted to 48 kHz stereo, scaled by its volume and delayed to its start in samples; `amix` sums them with `normalize=0`, so a voice keeps its level when music joins it, and `alimiter` (limit 0.98, latency compensated, no auto level) catches only the peaks where the sum would clip. AAC-LC at 192 kb/s, muxed with the video stream copied. A render with no tracks has no audio stream.
- **Findings.** A missing file is `missing_file`; one FFmpeg cannot read, one whose audio stream holds no samples (a header-only WAV: ffprobe reads its first packet), or a `<video data-audio>` whose source has no sound, is `media_unreadable`, in the module's `scene.html`. The track is left out and the render finishes with exit code 1. Files are checked while frames are captured.

**Rejected:**
- `amix`'s default normalisation: it divides by the number of inputs, so every track gets quieter when another starts.
- A plain sum without a limiter: overlapping loud tracks clip harshly.
- Capturing audio from the browser: not deterministic, and the clock is frozen.

## Rendering

The renderer splits the frame range across parallel workers. Each worker loads the root in its own headless Chromium, and for each of its frames seeks to *t*, waits until the page has settled, and screenshots it into its own FFmpeg segment. The segments are concatenated, and audio, mixed separately from `<audio>` and `<video>` tags, is muxed in at the end. Every command that captures frames (`check`, `snapshot`, `diff`, `render`) uses the same worker pool.

### Speed is a requirement

**Chosen:** every frame-capturing command parallelises across a pool of browser workers from v1. Slow paths are bugs.

**Why:**
- User requirement: no slow software.

### Render in parallel chunks, then concatenate

**Chosen:**
- `src/browser/pool.ts` runs N workers, each a separate Chromium process with one page (default N = half the logical CPUs, at least 1; `--workers <n>` overrides).
- `render` splits `[0, frames)` into N contiguous chunks. Each worker encodes its chunk into its own segment with identical encoder settings; FFmpeg's concat demuxer joins the segments with stream copy, then the mixed audio is muxed in.
- `check`, `snapshot` and `diff` distribute their sample times across the same pool.
- Video frame extraction (see Media) runs in parallel per file before capture starts.

**Rejected:**
- A single page: simplest, but roughly 1–3 minutes for a one-minute 30 fps video.
- Several pages in one browser process: they share one renderer and GPU process and scale worse than separate processes.

**Why:**
- Chunks are independent because every frame is a pure function of *t*; the determinism check guarantees it.

**Constraint:** each chunk must start on a keyframe so stream-copy concat is exact; a fresh encoder per chunk does this by default. The concat list gives each segment an explicit `duration`; otherwise the demuxer derives it from the packets, which x264's B-frame delay shortens, and frames after a boundary land early (measured in slice 1: 10 ticks of 1/15360 s at 8 workers). Each duration is the difference of the segment's end and start times, each rounded to whole microseconds, so rounding cannot accumulate over many segments.

**Frame selection:** frame *n* shows *t* = *n* / fps. A module renders every frame with *t* in [0, duration), and at least frame 0. `--range a,b` is half-open: frames with *t* in [a, b). Each endpoint is found by estimating *n* from *t* × fps and then comparing *n* / fps with the endpoint directly, so float error never adds or drops a frame. A duration that is not finite, or a frame index beyond 2^53, is an error; with `--range`, only frames up to its end are counted, so a long module renders a short range.

### Encoder defaults, plus a draft mode

**Chosen:**
- Default: H.264, `yuv420p`, CRF 18, preset `medium`, `+faststart`, at the project fps. `--crf` and `--preset` override. Output dimensions are rounded down to even numbers, as `yuv420p` requires, with a minimum of 2×2 (a 1-pixel side is padded).
- `--draft`: half resolution, preset `ultrafast`, CRF 28. Half resolution is captured directly (see the constraint below), so capture time also drops, not just disk.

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

Draft launches Chromium with `--force-device-scale-factor=0.5`: it keeps the layout and is the fastest. On the scaffold it renders 150 fps at 8 workers against 86 fps at full size.

### Freeze time with Playwright's clock and paused animations

**Chosen:** install Playwright's `page.clock` a minute before 0 and pause it at 0, before the page loads (an installed clock runs until paused, and `pauseAt` only moves forward: installed at 0, it had already passed 0 under load and failed with "Cannot fast-forward to the past"; installed on the context instead, CSS animations no longer seeked back correctly), so `Date`, timers and `requestAnimationFrame` advance only on command. The seek wrapper pauses all `getAnimations()` and sets their `currentTime` to *t*, so CSS animations run on module time from 0. They also start paused (`animation-play-state: paused !important` in every module's defaults), so none plays on the page's real clock before its first seek: one that had played, then was seeked onto an iteration boundary on a fresh page under load, was drawn about 12 ms off (16 of 200 tries, 0 of 200 paused from the start). It keeps every animation it has seen until the animation is cancelled or its element leaves the tree, because `getAnimations()` drops a finished animation without fill once *t* passes its end, and seeking back must find it again. Each seek and capture has 30 s; a seek that does not settle closes that worker and becomes a `runtime_error` finding at its *t*. When one worker fails, the pool aborts the others through an `AbortSignal`: an in-flight capture closes its browser at once, its FFmpeg is killed and reaped, and the command reports the first failure. Before each capture, `window.__reel.settle()` waits for `document.fonts.ready` and the images of the visible modules (see Media: Images); a video's frame is loaded and decoded inside the seek. No animation-frame wait: the paused clock would never deliver one, and CDP `Page.captureScreenshot` already produces a fresh frame that includes the seek. Keep capture behind a renderer interface (`Renderer` in `session.ts`) so the method can change.

Two settings removed the seek-path differences found in slice 1, where `--workers 1` and `--workers 4` differed by a few anti-aliased pixels on the scaffold. They fix those raster differences; they do not guarantee that every frame is independent of its seek path, which the determinism check (slice 4) still has to verify:
- Chromium runs with `--disable-partial-raster`, so a tile is rastered whole rather than only its invalidated part. No measured cost.
- The runtime sets `gsap.config({ force3D: false })`. GSAP's default writes `translate3d()` mid-tween, which promotes the element to a compositor layer whose raster depends on earlier frames.

**Rejected:** Chrome's `HeadlessExperimental.beginFrame` on a pinned chrome-headless-shell, as HyperFrames does. It guarantees the screenshot matches the seek and is faster, but it is Chromium-only, needs a pinned browser build and was a large source of complexity in HyperFrames.

**Why:**
- Portable and simple; lint and the determinism check cover animations nothing controls.

**Revisit when:** frames mismatch their seek in practice, or render speed matters more than simplicity.

### Capture PNG through CDP and pipe it to FFmpeg

**Chosen:** each frame is `Page.captureScreenshot({ format: "png", optimizeForSpeed: true })` over a CDP session, written to the stdin of a per-worker `ffmpeg -f image2pipe -c:v png`, which encodes the chunk's segment.

Measured in slice 1 on a 16-core Intel Core Ultra 7 356H, 300 frames of the scaffold at 1920×1080, wall time including browser launch and concat:

| Workers | PNG | PNG, `optimizeForSpeed` | JPEG q90 | JPEG q100 |
|---|---|---|---|---|
| 1 | 17 fps | 20 fps | 20 fps | 21 fps |
| 2 | 35 fps | 46 fps | 42 fps | 44 fps |
| 4 | 60 fps | 76 fps | 76 fps | 80 fps |
| 8 | 85 fps | 86 fps | 90 fps | 89 fps |
| 16 | 87 fps | 88 fps | 88 fps | 88 fps |

With the determinism settings and network isolation above, the chosen method measures 20, 47, 75, 86, 91 and 85 fps at 1, 2, 4, 8, 12 and 16 workers; `--draft` measures 94 fps at 4 workers and 150 fps at 8. Browser launch and concat take about 0.5 s of each run.

**Rejected:**
- JPEG: no faster end to end once the CPU is busy, and lossy before the encoder.
- WebP: about 500 ms per frame.
- Playwright's `page.screenshot`: about 15% slower per frame than CDP directly.
- Raw pixels: CDP offers no raw capture short of `HeadlessExperimental.beginFrame` (see above).

**Why:**
- Lossless input, and fastest at low worker counts; from 8 workers the machine's CPU is the limit (browser raster and x264 together), and every format converges near 90 fps. Limiting x264 threads or using preset `ultrafast` changed the result by under 10%.

### Only the project and the runtime are reachable

**Chosen:** the local server (`src/browser/server.ts`) serves the project directory and the runtime bundle, and only files whose real path (after symlinks) lies inside them. Chromium can reach nothing else, and each request to another host is an `error` finding (`network_request_blocked`) in `check`, `snapshot` and `render`.

Two layers block, and Playwright's events report (slice 6; slices 1 and 2 routed every request through Node):
- Chromium runs behind a proxy address that refuses connections, bypassed only for the server's host and port, with `<-loopback>` removing the implicit loopback bypass and WebRTC limited to proxied UDP. Every request to another host, from the page, a worker or anything else, fails at once.
- Service workers are blocked in the context, so none can answer requests.
- Reporting: `requestfailed` on the context and `websocket` on the page, for `http(s)` and `ws(s)` URLs whose host is not the server's. Reported: HTTP requests from the page and its dedicated workers (scripts, stylesheets and their `@import`s, images, fonts, `fetch`, XHR), and WebSockets from the page and its dedicated workers. Only blocked, without a finding: requests and WebSockets from a shared worker, which Playwright does not report, and anything else the proxy refuses (WebRTC, preconnects).
- Where the page knows the requester, it reports the blocked request itself with the module's `scene.html` as `file`, and that copy replaces the one without a file: images (see Media: Images). A blocked module stylesheet stops the mount; the blocked request's finding is reported with the mount error, which names the module.

The server binds to loopback only and answers only requests whose `Host` is its own address (`127.0.0.1:<port>` or `localhost:<port>`), so a site that rebinds its DNS name to 127.0.0.1 cannot read the project through the user's browser (slice 8, for `reel watch`, whose server lives as long as the user lets it). It answers a single `Range` per request, which the viewer's `<video>`, `<audio>` and draft player need to seek.

Routing every request through Node with `context.route` cost more than it bought: with 111 modules, Node spent about 1.6 s of CPU during a 0.9 s boot across 8 workers (slice 2), and every extracted video frame is a request. Measured in slice 6, a one-frame render (boot, one capture, encode) of a 111-module project at 8 workers takes 1.10 s against 1.57 s with routing (best of 4, interleaved, on a shared machine at load 10–35). A warm 300-frame render with a full-frame video, about 600 frame requests per worker, measured the same either way (8.7 s against 8.4 s, within noise). Lost: a request's finding now arrives as an event after it failed, not before; findings are read when the command ends, long after.

**Rejected:** allowing the network: more forgiving, but frames can differ between runs and CDN fonts or images fail late.

**Why:**
- Reproducible renders; external assets are caught at the first check.

## Media

Images and footage are ordinary `<img>` and `<video>` tags inside modules, with paths relative to the module directory. Images work as in any page; the runtime waits for them to decode. Video cannot be seeked frame-accurately in a headless browser, so `reel` extracts frames up front and shows the right frame for each *t*.

### Images: plain tags, decoded before capture

**Chosen:** `<img>`, SVG and CSS `background-image` from project files. Before each capture the runtime awaits `img.decode()` for every image in the visible tree, and preloads and decodes CSS background images found in computed styles.

How it works (slice 6, `src/runtime/media.ts`), so the settle step costs almost nothing per frame:
- Capture calls `window.__reel.settle()` after each seek. It walks the modules the seek left visible (a hidden module and its subtree are skipped) and waits for `document.fonts.ready` and each module's images.
- Discovery runs once per module, on its first settle: its `<img>` and SVG `<image>` elements, and every `url()` in an image property (`background`, `mask`, `border-image`, `list-style`, `content`, and custom properties) of its stylesheets (linked, imported and adopted) and of its `style` attributes. A stylesheet that appears later, linked or adopted, is read on the next settle; rules inserted into a sheet already read are not. Each stylesheet URL is loaded and decoded through a detached `Image` that stays referenced, so a rule that applies later (a class toggled at *t*, a module shown after a seek) paints it on its first frame. Chromium serves the second request from the document's memory cache even under the server's `no-store` (checked in slice 6).
- Later frames look only at what changed: a `MutationObserver` per module root reports added elements (rescan) and `style` attribute writes (check that element's URLs). Its callback keeps every record it is handed, and settle adds `takeRecords()`, so a change made during an async seek is not lost. An image already decoded for its current `currentSrc` is skipped. A `loading="lazy"` image is switched to eager, since decode() would otherwise wait for it forever. A `<picture>`'s `<img>` is decoded even without its own `src`.
- A broken image is a finding, not a hang: `missing_file` when the server answers 404 or 403, `media_unreadable` when the file exists but does not decode, once per URL, naming the candidate the browser selected (`currentSrc`), not the fallback `src`, with the module's `scene.html` as `file`. The capture goes on without the image. An image from another host is `network_request_blocked` with the module's file.
- **Animated images are rejected** (`animated_image`, error). GIF, APNG, animated WebP and AVIF, and SVG with SMIL or CSS animation, play on the browser's own clock, so the same *t* captured twice gave different pixels. The page reads each image file once: its first bytes give the format whatever its name; the browser's `ImageDecoder` counts the frames; an SVG's text shows `<animate…>`, `<set>` or `@keyframes`. The fix converts it to a video, which reel shows frame by frame, or to a still. Pinning the first frame was rejected: no API stops a decoded animation for an image in the tree.
- **An SVG shown as an image never loads other files**: browsers block an SVG image's external references (`<image href="photo.png">`, a `url()` to a file). The SVG's text is scanned for `href` and `url()` targets that are neither fragments nor `data:` URLs; each such SVG is `image_external_resource` (error). The fix inlines the files as `data:` URLs, or puts the SVG markup in `scene.html`.
- Not covered: an image URL that appears only in a computed value, never in a stylesheet or `style` attribute (a URL built in a custom property by script at seek time).

**Rejected:** a special image element: plain HTML is what agents write correctly.

### Video: extract frames up front, swap them in by time

**Chosen:**
- `<video src data-start data-offset data-audio>` inside a module. `data-start`: module-local second the clip starts (default 0). `data-offset`: in-point in the source (default 0). The clip shows until the source ends or its module ends. `data-audio` includes its sound in the mix; otherwise it is silent.
- Before capture, FFmpeg extracts the frames the clips show into `.reel/cache/video/<content-hash>/<index>.jpg`, files in parallel, reused across runs.
- During `check`, `snapshot`, `diff` and `render`, the `<video>` element shows the frame for the current *t* as its content; nothing is copied to another element.
- Lint flags `autoplay`, `.play()`, `.pause()` and `currentTime` writes (see Checks: Ban animation not driven by `seek`).

**Frame mapping** (`clipSourceTime` and `sourceFrameAt` in `src/runtime/frames.ts`, shared by the page and the extractor):
- The clip's first frame is the first module frame at or after `data-start` (every boundary is a whole frame), and shows the source at `data-offset`. Module frame *n* shows source time *s* = `data-offset` + (*n* − first) / fps.
- At *s* the clip shows what a player shows: the last source frame whose timestamp is at or before *s* (with 1 µs tolerance for float error). Timestamps count from the container's start time, as FFmpeg's `-ss` does, so a source whose first timestamp is not 0 starts at 0 and its sound stays in sync; they come from the packets ffprobe lists (sorted into presentation order, edit-list-discarded packets dropped), so variable frame rates and any source fps map exactly.
- Before the clip's first frame, before the source's first timestamp, and from the end of the source's last frame on, the element is `visibility: hidden`: it paints nothing, its box included. It keeps its intrinsic size (a transparent SVG of the frame's display size), so layout does not jump when the clip starts. Every source is probed, also one no clip shows in the rendered range, so a range render lays out the same.
- FFmpeg's `-ss t` returns the first frame at or after *t*, not the one showing at *t*; the two agree whenever *t* falls on a frame. The test compares against FFmpeg's decoded frames and their timestamps.

**The swap** keeps the `<video>` element's box and styles authoritative. A capturing page boots with `capture: true` in its boot JSON: before a module's markup enters the page, each `<video>` and `<audio>` gets `preload="none"` and loses `autoplay` (lint flags it; it would override `preload`), so the browser never fetches the file, not even its metadata; `src` stays, so selectors on it still match. `window.__reel.useFrames(sources)` turns the swap on, for every capture, also when no clip is in the rendered range; the live viewer does neither, so `<video>` plays natively there. Each `<video>` gets a `data-reel-video` id and a rule in a stylesheet adopted into its module's shadow root, `video[data-reel-video="3"] { content: url(".../17.jpg") !important }`. CSS `content: <image>` makes Chromium paint the element as that image (checked in slice 6), so `object-fit`, `object-position`, border radius, filters, transforms, and CSS or GSAP animations on the `<video>` all apply unchanged. The module's seek sets the rule from *t* alone, after loading and decoding the frame through a detached `Image`, so the frame is a pure function of *t* on every seek path; the next frame starts loading while the current one is captured. An author's `visibility: … !important` in a cascade layer beats the swap's unlayered `!important`; the first time a video is hidden, its computed visibility is checked once, and a video that stays visible is a `runtime_error` naming it. Only `src` is read: a `<video>` or `<audio>` with `<source>` children and no `src` is `module_markup_invalid`.

**Discovery.** After building, each module reads its `<video>` and `<audio>` elements (`ModuleMedia`), and the page lists them with their mount as `window.__reel.media`. The pool reads that from the first booted session, so a tree of modules and a submodule rendered alone both know their clips before any capture, and places each on the rendered frames with `src/media/clips.ts` (its mount's window cut by its ancestors' and by `--range`). A `data-start`, `data-offset` or `data-volume` that is not a number ≥ 0 is `module_markup_invalid`.

**Extraction** (`src/media/video.ts`):
- Only the source frames the clips show inside the rendered range are extracted: per file, the first and last frame each clip shows, merged into ranges, minus frames already in the cache. Each run of missing frames is split into chunks of at least 48 frames, one FFmpeg process each, at most one per CPU over all files. A chunk seeks halfway between the frame before its first and its first, so FFmpeg's accurate seek makes that frame the first out, and writes every decoded frame with `-fps_mode passthrough`, named by source index. Frames are therefore independent of the project fps and shared by every fps, range and clip.
- FFmpeg writes the images on the source's own clock (`-enc_time_base demux`): the default encoder time base is coarser, and a seek can shift two timestamps onto one tick, which drops frames (reported for a 30 fps VP9 WebM with a non-zero in-point; not reproduced with FFmpeg 9.0.2 here, where the test covers a 29.97 fps WebM).
- Frames are JPEG, `-q:v 2`, scaled to square pixels at the display size and converted to BT.601 full range, which browsers assume for JPEG (without it a BT.709 source shifts colour by up to 15 levels). Measured in slice 6 on a 1080p30 source with grain, 300 frames:

| Format | Extract (one FFmpeg) | Disk per frame | Chromium decode per frame |
|---|---|---|---|
| JPEG `-q:v 2` | 1.7 s | 0.73 MB | 16 ms |
| PNG, compression 1 | 4.6 s | 3.7 MB | 44 ms |
| WebP q90 | 21.6 s | 0.71 MB | 49 ms |

  JPEG is lossy, but at `-q:v 2` well under the x264 CRF 18 that encodes the output.
- **Cache key:** the SHA-256 of the file's content, so a renamed file or a file in a `reel diff` base tree reuses the frames. The hash is remembered in `.reel/cache/video/keys/<sha1 of real path, size, mtime and ctime in ns, inode, device>`, so a warm run costs a `stat` and a small read per file and hashes nothing. Any write changes the change time, even when the mtime is restored afterwards, so the key cannot go stale. Nothing read from a file is published (key, `index.json`, frames) unless its identity is unchanged since it was hashed; otherwise the command stops (exit 2) and asks to run again. `<content-hash>/index.json` holds the probed timestamps and display size.
- **Concurrent runs** take `<content-hash>/lock` around probing and extraction, with the same lock as `reel add` (`src/project/lock.ts`, see the CLI table); a second run waits up to 10 minutes, then finds the frames, or stops with an error naming the lock. The lock is held until every chunk has stopped, also when one fails. Each chunk writes into its own `tmp-<pid>-<random>/` and renames finished frames into place, so the cache never holds a partial frame; temporary directories left by a crash are removed under the lock.
- **Errors.** A missing file is `missing_file`; one FFmpeg cannot read, or that ends before a needed frame, is `media_unreadable`. Either way its clip stays hidden and the render goes on. A failure of the cache itself (a directory that cannot be created, a frame FFmpeg cannot write: its error names the output path) stops the command with exit 2 and the failing path, since re-encoding the source would not help. A tool that dies without a message reports its exit signal.

**Rejected:**
- Seeking the `<video>` element itself (`currentTime` + `seeked` / `requestVideoFrameCallback`): no extraction step, but headless Chromium does not seek frame-accurately and frames differ between runs.
- A separate `<img>` over the video with copied styles: every property, animation and selector aimed at the `<video>` would have to be mirrored, and transforms or animations on it would drift.
- The `poster` attribute: it also respects `object-fit`, but the page cannot tell when a new poster has loaded.
- Extracting at the project fps with FFmpeg's `fps` filter: its rounding decides the mapping, frames depend on fps and offset phase, and slow sources store duplicates.

**Measured** in slice 6: 300 frames at 1920×1080, 30 fps, 8 workers, best of 4 interleaved runs on a 16-core machine shared with other test runs (load 10–35), so absolute numbers are pessimistic:

| Project | Render | Capture alone, 1 worker |
|---|---|---|
| Solid background, one moving box | 3.5 s (87 fps) | 36 ms/frame |
| Six 640×360 JPEG `<img>`s and a CSS background, moving | 4.6 s (66 fps); 4.4 s with image settling turned off | 54 ms/frame |
| One full-frame still of the footage below | 6.2 s (49 fps) | 91 ms/frame |
| Full-frame 1080p30 footage with grain, warm cache | 8.7 s (34 fps) | 92 ms/frame |
| The same, cold cache (300 frames extracted, 71 MB) | 11.2 s (27 fps) | |

The swap costs about 1 ms per frame over a still of the same content: the next frame decodes while the current one is captured. Detailed full-frame content is what costs, in PNG capture and in x264. Image settling costs within noise.

**Cost:** disk space in `.reel/cache/video/` (a minute of 1080p footage is about 210 MB of JPEG frames), and an extraction pass the first time a frame is needed. The cache has no bound: evicting frames a later render needs costs an extraction pass, and which footage is still in use is the project's business. `reel doctor` reports the size of `.reel/cache/`; deleting it is always safe. A source faster than the project fps extracts frames no clip shows (a 60 fps source at 30 fps extracts twice the frames); a source larger than the stage is extracted at full size.

## Checks

All checks report the same finding shape. Static lint reads source; the browser checks (determinism, layout, timing) seek a sample grid of times and measure the page.

### One finding schema for every check

**Chosen:** lint, check, timing, diff and watch mode all report findings as:

```ts
type Finding = {
  code: string;                       // stable snake_case id, e.g. "text_box_overflow"
  severity: "error" | "warning" | "info";
  time?: [t0: number, t1: number];    // span in seconds; absent for static findings
  file?: string; line?: number;       // source location when known
  selector?: string;
  rect?: { x: number; y: number; w: number; h: number };
  message: string;
  fix?: string;                       // concrete change; absent on info
};
```

Findings from a time sweep merge into spans and are reported only if they persist past a per-code minimum duration. A check reports an observation per sampled time; observations of one code at one place (file, line, selector) on consecutive sampled times form one span `[first, last]`, and a sampled time without it ends the span. A span is reported when `last − first` reaches the code's persistence, so a code with persistence 0 reports a single sample, and one with 0.5 s needs samples at least 0.5 s apart. The merged finding keeps the first sample's message and the union of the samples' rects. The catalog's severities and persistences are one table in `src/checks/findings.ts`, which every check reads.

- `error`: must be fixed before render.
- `warning`: probably wrong; fix it or keep it deliberately and say why.
- `info`: tells the agent something without implying a fix (for example "chapter 3 has no audio").

**Rejected:** a separate output shape per command: the agent and watch mode would need to handle each source differently, and the agent instructions would grow.

### Ban animation not driven by `seek`, statically and at runtime

**Chosen:** animation is allowed; animation that runs outside `seek(t)` is not. Two layers:
- Static lint flags known patterns: `setInterval`/`setTimeout`, `requestAnimationFrame`, `Date.now`/`performance.now`, `Math.random`, CSS `transition`, `<video autoplay>`, calls to `.play()`. CSS `@keyframes`, including infinite ones, stay allowed because the seek wrapper positions them.
- A runtime determinism check renders each sampled frame twice: once by seeking straight to *t*, once arriving at *t* after visiting other times. Any pixel difference is an error: the frame is not a function of *t*.

**Lint reads source, never greps it** (slice 4). JavaScript is parsed with `oxc-parser`, CSS with `css-tree`, markup with parse5, so comments and strings never match. A light scope analysis (`src/checks/lint/scope.ts`) follows names: a local named `performance` is not the global; `const p = performance; p.now()`, `const { now } = performance` and `window["Math"]["random"]` are. It knows what `build`'s `ctx` holds (`ctx.tl`, `ctx.gsap`, `ctx.q`, also destructured) and what GSAP calls return. Lint covers the module subtree from `readTree`, the stylesheets its markup links and `@import`s, the shared stylesheets, and every project script `scene.js` imports by relative path; files under `vendor/` are not linted. Each file is read and parsed once; rules whose answer depends on the module using a file (its fonts, the custom properties it sees, its media elements, whether a script is its `scene.js`) run once per module that uses it, and equal findings are reported once. Lint sees files as the server does (`locateFile` in `src/project/paths.ts`): a directory or a symlink out of the project is not a file.

Static lint is best-effort; the runtime checks (determinism, blocked requests) are the backstop. A false positive sends an agent to fix code that is fine, so every known false positive is a bug. A false negative is fixed only when a simple, local analysis catches it: a name bound to a literal, a `const` in the same scope, nested destructuring, a `var()` with a declared value or fallback. Lint does no general data flow; what needs evaluation is left to the browser.

Decisions where a rule could go either way:
- `new Date(…)` with arguments is a fixed date, a function of its arguments, and allowed; `new Date()`, `Date()` and `Date.now` read the clock.
- A CSS transition only animates with a duration or delay other than zero, so `css_transition` fires on `transition`, `transition-duration` and `transition-delay` declarations (and `el.style` writes of them) that have one; `transition: none`, `transition-property` and `transition-timing-function` alone never animate. A value that is exactly `var(--x)` is judged by every value declared for `--x`.
- `media_playback_call` fires only where the receiver is known to be a media element: from `querySelector`/`querySelectorAll`/`ctx.q` with a selector whose last compound names `video` or `audio` or the `id` of one in the module's markup, `getElementById` of such an id, `createElement("video")`, `new Audio()`, and elements of those lists. `timeline.play()` and `animation.currentTime = …` are not media; a media element reached some other way is left to the determinism check.
- `layout_property_tween` fires on `to`/`from`/`fromTo` called on GSAP (`ctx.gsap`) or a timeline (`ctx.tl`, `gsap.timeline()`, a chain of either), for `top`, `left`, `width`, `height` and `margin` (and its longhands) in the vars, in `css`, `startAt` and `keyframes`. A plain object target (`tl.to(state, { width })`) animates a number, and `set` and `attr: { width }` are not layout tweens.
- `font_not_declared` judges the families before the first generic or declared family; later ones only fill in missing glyphs. A family counts as declared by an `@font-face` in a shared stylesheet or in the module or a module it mounts, since those are the fonts that load when the module runs alone. A font declared only in a sibling therefore is flagged: alone, the module would render in a fallback.
- `host_animation` fires on `animation` or `animation-name` (other than `none`) in a rule whose selector is `:host` or `:host(…)`, with no combinator, in a module's styles or a shared stylesheet (which is linked into every shadow root).
- `bare_import` fires on any import specifier that does not start with `./` or `../`, including a root-relative `/x.js`; one naming GSAP is `gsap_loaded_by_module` instead.
- `module_markup_invalid` for an `overlap` longer than the scene before it is reported statically when that scene's `duration` is a number literal; otherwise the runtime reports it.
- A script that does not parse is `runtime_error` at the parser's line: loading it would fail the same way.
- `var(--x)` is judged by the values the module sees for `--x`: its own declarations, else its nearest declaring ancestor's, else the shared stylesheets', else the `var()`'s fallback; a sibling's value never counts. Any `var()` in a value is expanded this way (at most 16 combinations).
- `external_url` also covers `image-set("…")` strings, the absolute URLs in a custom property's value (its relative URLs resolve where it is used, so they are not checked), and `import()` of a template literal without substitutions.
- `scene_export_invalid` follows `export { scene as default }` and a top-level `const`; a later duplicate key wins, and a spread, getter or computed key after a property leaves it undecided.
- Any `on*` attribute in module markup is `inline_event_handler`: the browser runs it outside `build` and `seek`. Its code is not linted.
- A GSAP vendored under a name other than `gsap…` is not detected.

Lint over 200 modules takes about 60 ms warm (measured in slice 4), so watch mode can run it on every save.

**How the determinism check visits times** (slice 4, `src/checks/determinism.ts` and the sweep in `src/checks/check.ts`). The samples are cut into chunks of eight by index, whatever the worker count, and each chunk is one unit of work with two fresh views (`Session.open`: a new browser context in the worker's Chromium, so empty storage, its own page load and its own `build`):
- the forward view seeks the chunk's samples in ascending order, as `render` seeks its chunk; its capture is the frame every check measures;
- the alternate view, before each capture of *t*, seeks the frame just before *t*, *t* itself, a frame before the module on screen at *t* (or frame 0), and a frame after it (the next module's first frame, or the last frame), then comes back to *t*.

Any pixel difference is `nondeterministic_frame`, with the time span and the bounding rect of the differing pixels. Frames are compared byte for byte and decoded (`src/checks/png.ts`) only when the bytes differ. The finding names a module's `scene.js` only when that module's elements alone paint inside the rect in either view (from the probe); otherwise the message lists the modules painted there and `file` is absent.

What it guarantees: every sampled frame is compared between two independent builds; between arriving forward and arriving backwards (from inside another module where there is one); and between a first and a second visit, after its unsampled neighbour frame was visited. Frame-path state, build-time randomness, state kept across seeks or hides, and render-order differences between overlapping tweens all show. The result depends only on the sample list: the same for any worker count, byte for byte. What it does not guarantee: frames between samples are not compared; a frame that differs only when it is the very first frame a fresh page seeks is caught at each chunk's first sample, not at every sample; a difference that needs a visiting order other than these paths (a third visit, or one module's history combined with another's) can pass. The plan's own example, a GSAP `.from()` entrance overlapping a tween of the same property, fails: GSAP renders overlapping tweens in time order moving forward and in reverse order moving back. (A `.from()` with `immediateRender: false` alone does not: GSAP 3.15 reverts it when the playhead rewinds past its start.)

Measured on an eleven-module project at 1920×1080: a fresh view opens and closes in 90 ms (a new page about 25 ms, the navigation and build the rest; it was 155 ms before slice 6 dropped request interception), against 1 ms per seek, 35 ms per capture and 7 ms per probe. Serving project files from memory would save at most a few milliseconds per load (the server answers 14 parallel requests in about 2 ms), so files are read per request. Chunks of 1, 4, 8 and 16 samples took 49.3, 19.7, 14.7 and 13.7 s on one worker for 130 samples; eight keeps a cold first seek every eight samples at about the cost of sixteen.

**Rejected:** static lint only, or a large rule list like HyperFrames' ~130 rules: neither catches library internals or cold-seek bugs such as GSAP `.from()` differing by seek path.

**Why:**
- One mechanism covers a class of bugs no rule list enumerates; static rules stay few and give early, located fixes.

**Cost:** one extra capture and four seeks per sampled frame, plus two page loads per eight samples. On a 30 s, eleven-module project at 1920×1080 (130 samples), `reel check` takes 14.3 s on one worker, 4.3 s on four and 3.7–4.3 s on eight (30–35 samples/s, browser launch and lint included), against 8.9 s to render its 900 frames on eight, measured together on the 16-core machine of slice 1. The previous version (one reload and a warm path per sample, on the page the reload left) took 20.1, 5.9 and 4.2–5.4 s there.

### `reel diff` compares against a git revision

**Chosen:** `reel diff [dir] [--base <rev>] [--at <t,…>]` (default `HEAD`) compares the working tree with a git revision.
- Base frames: capture the same sample times in the revision's tree and cache them on disk, so a second run captures only the working tree. The base capture reuses the project's `.reel/cache/video/`.
- Edited modules: modules with files changed between the revision and the working tree, uncommitted and untracked changes included.
- Findings: pixel changes outside the edited modules' time windows, or outside their shadow hosts' boxes, are `warning` (`unexpected_change`). Changes inside are `info` (`expected_change`) with their rects, so the agent sees what its edit did.
- Not a git repository: `error` (`diff_needs_git`). `reel init` never runs `git init`; version control stays the user's choice.

How it works (slice 7, `src/diff/`):
- **The base tree** is exported, not checked out as a worktree: `git read-tree` of the project's tree into a temporary index file, then `git checkout-index --prefix` into `.reel/cache/rev/<tree id>/tree/`, through a temporary directory renamed into place. The repository's index, refs and `git worktree list` stay untouched, and nothing in git refers to the cache, so deleting `.reel/` by hand leaves nothing behind. Checkout filters apply as in a normal checkout. The key is the project's tree id at the commit (`git rev-parse <commit>:<prefix>`), so a project in a subdirectory of the repository works, and commits that leave the project alone share one export.
- **What git cannot export** stops the command with exit 2, naming the path: a submodule (gitlink) inside the project, and a Git LFS pointer (a small file starting with the LFS spec line, left when git-lfs is not installed).
- **Ignored files** (large media kept out of git) have no version at the base, so the base borrows the working tree's: each ignored file in the project, other than under `.reel/`, is hard-linked into the base tree (copied where links fail) unless the base tracks a file at that path. Links whose file is no longer ignored are removed. A change to an ignored file therefore shows on neither side.
- **Base frames** live in `.reel/cache/rev/<tree id>/frames/<key>/`, keyed by the module, the reel version, the Chromium build and the borrowed files' paths, sizes and mtimes: `<frame>.png`, `<frame>.json` (the shown mounts' host boxes, from `Session.hosts`) and `info.json` (duration, fps, size, mounts). A frame is complete once its PNG exists; files are written through a rename. A warm run whose frames are all cached boots no base browser. The base pool serves extracted video frames from the working project's `.reel/cache/video/` (`cacheRoot` in `PoolOptions`). Concurrent runs take turns on `.reel/cache/rev/<tree id>/lock` (`src/project/lock.ts`, 10 minutes); the second finds the frames.
- **The cache is bounded.** Each run marks its tree as used (the mtime of `.reel/cache/rev/<tree id>/used`; the directory's own changes with every lock taken in it) and then removes the exported trees beyond the three most recently used, skipping a tree used within the last 10 minutes (a run reads its frames after releasing the lock) and one whose lock another run holds. A long video's base frames are tens of megabytes per tree; three keeps `HEAD` and a few recent bases warm.
- **When the base shows nothing to compare**: a revision without the project or the module (`absent`), or with another canvas size, makes every sampled frame wholly changed; the files that differ (all new, or `reel.json`) are edited, so the result is one `expected_change` per module that says why. A base that does not boot with the current runtime (an old `scene.js` that throws, a `reel.json` that no longer parses) stops the command with exit 2 and the base's messages; it is not cached, since a boot can also fail under load.
- **Which times.** The working tree's sample grid (`sampleTimes` in `src/checks/sample.ts`), or `--at`. Each working frame is paired through a mount on screen in both trees (same mount id), at the same time local to that mount: the innermost mounts on screen first, those without edited files before edited ones, then their ancestors up to the rendered module, whose local time is absolute time. The first whose mapped base frame it shows decides (`src/diff/pair.ts`). An agent that lengthened chapter 2 is told about chapter 2's new frames only: later chapters are compared at their own local time. A frame with no counterpart is compared with nothing: all of it changed. Cost: a parent's own animation over a child that moved in time shows as a change of the parent.
- **Which modules are edited** (`src/diff/edits.ts`): changed files come from `git diff --name-only <commit>` and `git ls-files --others --exclude-standard`, inside the project and outside `.reel/`. A module uses its `scene.html`, `scene.js` and every project file they reach by reference, as `ProjectRefs` (`src/project/refs.ts`, shared with `reel watch` since slice 8) reads them with lint's parsers: in markup and SVG, URL attributes, `srcset`, and `url()` and `@import` in styles; in CSS, `url()`, `@import` and `image-set()`; in JavaScript (oxc), every string literal and every template literal without substitutions, so static and dynamic imports and `new URL("…", import.meta.url)` count. Names resolve relative to the file, or to the project root with a leading `/`, and are followed through JS, CSS and SVG files. A string that only looks like a path over-attributes, which only makes a change expected. `reel.json`, the shared stylesheets and what they reach touch every module. A changed file nothing references belongs to the deepest module directory holding it other than the root's; outside them it touches nothing. All mounts of an edited module are edited.
- **Comparing.** Bytes first: equal PNGs are equal pixels, and each frame is compared as soon as it is captured, so only changed samples pay for decoding. Then both are decoded (`differingCells` in `src/checks/png.ts`; zlib on libuv's thread pool) and every 8 × 8 cell holding a differing pixel is sorted by the point at its centre. It is expected when an edited mount shown in either tree has a host box holding it, or when an edited module paints it: the topmost painting element there in the working frame (`Session.probe`, run only on changed samples) belongs to an edited mount, which covers content outside its own host. An expected cell belongs to that painter, else to the deepest edited box; an unexpected one to the painter, else to the deepest working box. No tolerance: both trees are rastered by the same Chromium build with the same flags on one machine, which gives identical pixels for identical content (the slice 1 and slice 4 determinism settings). A module that is not a function of *t* shows as a change; `reel check` names it.
- **Findings.** One sample's cells merge per verdict and owner into one rect; samples merge into spans with `mergeSamples`. `file` is the owner's `scene.html`; `selector` names, through the probe of the sample where the change is largest, the owner's element whose visible box best matches the rect (intersection over union), so a changed title names the title rather than the background. Messages name the edited files (`expected_change`) or the modules that were edited (`unexpected_change`). Text output leads with a verdict line: unexpected count, or "only expected changes", or "no changes".
- **Images.** For each finding, `.reel/snapshots/<module path>/diff-N.png` (numbered from 1, zero-padded) shows the base frame and the working frame side by side, at most 800 px wide each, at the sample where its change is largest, with the rect outlined; `--json` lists them as `images: { finding, t, path }[]` (`finding` indexes `findings`). One sheet screenshot per finding on the pool, into a staging directory in the snapshot directory; then, under `.diff.lock` there, the module's `diff-*.png` of an earlier run are removed and the new ones renamed into place. Two concurrent runs on one module therefore never delete each other's images half-written or leave a mix: the last to publish wins whole.
- **Speed.** Measured on the 16-core machine of the Rendering section at 8 workers, eight 5 s chapters at 1920×1080, 30 fps (168 sampled times), load average 9–14 from other test runs: cold 5.4 s (both trees booted and captured), warm 3.3 s (2.4–2.8 s at load 7–9; the working tree only), warm with one chapter's title edited 4.1 s (20 changed samples decoded and probed, one image). Decoding a 1080p capture takes 37 ms (26 ms zlib, 11 ms unfiltering).

**Rejected:**
- `reel init` running `git init` and committing the scaffold when no repository exists: user decision; `reel` does not touch version control.
- Baselines stored with `reel diff --accept`: extra state the agent must remember to update.
- `git worktree add` for the base tree: registers a worktree in the user's repository, which shows in `git worktree list` and outlives a cache deleted by hand.
- `git archive` for the base tree: honours `export-ignore`, which can drop files the video needs, and runs no checkout filters.
- Pairing frames by absolute time only: one lengthened chapter would mark every later chapter as changed.
- The agent names its edit target (`--expect <module|selector>`): more precise inside one module, but needs input on every call.

**Why:**
- User direction: git already records what changed and what the last good state was.

### Motion assertions live in `scene.js`

**Chosen:** a module may export `expect`, evaluated by `reel check` on the same sampling grid:

```ts
export const expect: Assertion[] = [
  { appearsBy: "#logo", at: 1.2 },          // visible (opacity ≥ 0.5) by t
  { before: ["#title", "#subtitle"] },      // a appears before b
  { staysInFrame: "#card" },                // never leaves the canvas
  { keepsMoving: "#bg", maxStatic: 2 },     // never static longer than maxStatic s
];
```

Selectors resolve inside the module's shadow root. A selector matching no element or several elements is an error.

How it works (slice 5, `src/checks/assertions.ts`). The type is `reel.Assertion` in `templates/reel/types.d.ts`, which `reel init` writes to `.reel/types.d.ts`; the check reads that same declaration, so there is one definition. The runtime keeps each module's `expect` export as written (`ModuleInfo.expect`); the CLI validates it, and an export that is not an array of these four shapes (unknown keys, a missing `at`, a negative `maxStatic`) is `scene_export_invalid` in that `scene.js`, while its valid entries are still checked. Assertions are judged per mount, over the samples where the mount is on screen:
- **Visible** means rendered (`checkVisibility` with `visibility`), composited opacity at least 0.5 across shadow boundaries, and some part of its border box on the canvas: the same 0.5 the text checks call readable.
- **`appearsBy`** is judged at exactly *at*: each `appearsBy` time (module start + *at*) is added to the sample grid (not with `--at`), since on a 0.25 s grid `at: 1.2` would otherwise be judged at 1 s or 1.25 s, and either can be wrong. An `at` at or past the module's end fails.
- **`before`** compares the first sample at which each is visible. Both must appear; on the same sample, the one with the higher opacity is first, and equal opacity fails: within one sampling step the two appear together to a viewer.
- **`staysInFrame`** fails at each sample where the element is rendered at opacity ≥ 0.01 and its border box reaches more than 0.5 px outside the canvas; the failures merge into a span.
- **`keepsMoving`** fails over a run of samples with the same rect, opacity, computed `transform` and individual `rotate`, `scale` and `translate` lasting longer than `maxStatic` from first to last sample (so the stillness reported is certain).
- A selector that matches zero or several elements, or does not parse, is `expect_selector_invalid` at each sample, and assertions using it are not judged. Findings carry the module's `scene.js` as `file` and the assertion's selector; each mount and each assertion keeps its own span, so a card that fails both `staysInFrame` and `keepsMoving` gets two findings.

**Rejected:**
- A JSON sidecar file: a second file per module, separated from the tweens it constrains.
- Deferring: they are cheap, since they reuse the check's sampling, and let the agent state intent next to its tweens.

### What the measured checks measure

**Chosen** (slice 5 and its review; `src/checks/text.ts`, `layout.ts`, `contrast.ts`, `timing.ts`). Every sampled frame is probed once (the probe's walk, extended; no second walk), and every rule below reads that probe. A finding names the element's module `scene.html` as `file`, its probe selector (which `resolve` names exactly), the rect of what is wrong, a message with the measured value against the threshold ("font size 22 px on screen, minimum 28.1 px"), and a `fix` naming a concrete change. Two mounts of one module, and two assertions on one selector, keep their own findings: observations carry an internal `place` (the mount, or the mount and assertion) that merging keys on and the output drops.

**What counts as text.** Ink, not element boxes. The probe records each run of non-space characters of an element's own text nodes, per line: its content area (`Range.getClientRects`, ascent to descent) and its ink, from the font's metrics (canvas `measureText` in the element's font, letter spacing and case, placed on the run's baseline and scaled as the content area is). Every geometry rule measures ink, so tight leading on display type, where content areas overlap and ink does not, is not overflow or overlap. A *text block* is an element that is not inline-level, with its own text and the text of every inline-level descendant (`display: inline…`, not absolute, fixed or floated). A `<b>` inside a sentence is part of the sentence, and a word split into forty `inline-block` spans for a per-letter entrance is one block, so it neither overlaps itself nor yields forty findings; a `<br>` or a nested block separates words. Text a flex or grid container lays out as items is one block per item. Each word keeps its own element's opt-outs, so `NEXT <span data-allow-overflow>STEPS</span>` exempts STEPS and still judges NEXT. SVG `<text>` is not measured (the probe treats an `<svg>` as one image), and canvas text cannot be: only pixels show it. Pseudo-element text (`::before` content) is not measured.

**Size on screen** is the computed size scaled as the run's content area is on screen: a `scaleY(0.16)`, a perspective that pushes text back, or a title scaled to 0.3 all count, whatever `font-size` says.

**Readable text.** A word counts when its element is `visibility: visible` with composited opacity at least 0.5 and some ink lies on the canvas and inside its clipping ancestors. Text below 0.5 is fading in or out, or a deliberate ghost: no layout or contrast rule judges it. The same 0.5 makes an `expect` element visible.

**Motion.** Brief states are the catalog's persistence; longer entrances are the motion rule. Each candidate finding lists the blocks or images it is about, and each frame records every block's and image's state (rounded ink bounds, opacity, size and the `filter`s on it and its ancestors). Candidates of one finding on consecutive samples form a run. A run is reported (then merged with the catalog's persistence) when at one of its samples all its elements are at rest: their state equals that at a neighbouring sample, or no neighbouring sample shows them. A run whose elements move at every sample is an entrance, exit or other transition, and is reported only when it lasts 1.5 s. So a title sliding in from off-canvas over 1.2 s, scaled up from 0, revealed through a mask or sharpened from `blur(28px)` is not reported; a ticker that sits half off the edge while it scrolls for 2 s is. Text on either side of a declared `overlap` is not judged for contrast while that window shows: the cross-fade changes what lies behind it.

**The layout rules** (geometry only; `reel watch` reports them in its `fast` batch).
- `text_overflow`: ink outside the block element's padding box, beyond 5% of the size sideways and beyond 0.3 em above or below: descenders and accents hang that far under a line height below 1, while a box too small for its text spills by a line or more. Text a clipping ancestor cuts because it spills from its own box is reported as overflow only.
- `clipped_by_ancestor`: text only, by more than a tenth of its ink height, per axis: `overflow-x: clip` with `overflow-y: visible` clips nothing vertically, and the message names the property that clips. Images and boxes are cropped on purpose (masks, Ken Burns inside a frame, rounded cards), so their clipping is not a finding. A block entirely clipped is not shown and not judged; one with some words visible and others clipped is.
- `out_of_canvas`: text ink, by more than a tenth of its height, when some of the block shows. Images (`img`, `svg`, `canvas`, `video`, `iframe`, `object`, `embed`, at opacity ≥ 0.5) only when they cross an edge without spanning it or crossing the opposite edge too: a full-bleed background, a zoomed photo, a panel bleeding off one side or a band of footage bleeding off both is deliberate; a logo half off a corner is not. Boxes that paint only a background or border are decoration and may bleed. Out of canvas implies outside the safe zone; only `out_of_canvas` is reported.
- `outside_safe_zone`: readable ink outside the centred 80% by more than 0.2% of *S*; an image reaching into the outer 5% of a side without bleeding off it.
- `text_too_small`: the block's smallest size on screen against 0.026 *S*.
- `text_overlap`: ink of two different blocks that intersects by 15% of the smaller ink height in both directions, and ink of two lines of one block (lines whose content areas start a third of a line apart) that does: `line-height: 0.53` collides, 0.88 on display type does not. Words of one line touch by design (kerning, per-letter spans) and are not compared. The block that paints later is the subject; the message names the other.
- A text pair, or a text and a cover, from two mounts on the two sides of a declared `overlap` (each sibling's subtree) is not compared while that window shows.

**Contrast and occlusion** (`text_occluded`, `low_contrast`; pixels, so `reel watch` reports them with `pixels`). Three images of the region holding every readable word, all at the sample's *t*:
- **A**, the frame as shown, cut from the forward capture (`decodeRegion`, see Speed);
- **B**, the glyph fills made transparent, shadows and strokes kept: the background behind the glyphs, whatever paints it (gradients, images, video, and a halo or stroke that sets the glyphs off);
- **M**, the glyph mask: every text white with no shadow or stroke, everything else transparent or hidden (backgrounds, borders, shadows, images, filters, blend modes) on black, with opacity, transforms and clipping unchanged. M shows where ink should be, covered or not, at the brightness its opacity gives.

B and M are captured in the chunk's *diagnostic view*, a third fresh view seeked to the same *t* (`Frame.diagnostic`), never on the forward or alternate view: a page that reacts to its own DOM (a `MutationObserver`) cannot carry the measurement into the sweep's captures, and the determinism pass compares untouched pages. The forced styles go in a stylesheet adopted by every module's shadow root (and one on the document for M's black page); each element with text of its own is then read, and where the author's cascade still wins (an important inline fill, an important declaration in a layer, `background-clip: text`), that element gets an important inline style, in the diagnostic view only. For `background-clip: text` only the layers clipped to the text are dropped, so a `padding-box` layer behind it stays in B. A block whose fill still does not take is not measured. Everything is removed afterwards and each `style` attribute restored, so the view serves the next sample. CDP offers nothing that styles shadow trees from outside the author origin (`CSS.createStyleSheet` adds a document-level inspector sheet, which does not reach into shadow roots), so the diagnostic view is the mechanism.
- **Ink** is an M pixel at 60% or more of its word's expected brightness (255 × the element's composited opacity).
- **Occlusion:** a cover candidate is an element painted later (the probe's `z`) with a background or an image, not the word's own element or one of its ancestors (a child of the heading counts), over the word's ink. A word is hidden when a quarter or more of its ink is unchanged between A and B (channel difference < 8) and lies under a cover. So a strip or overlay that touches no ink never counts, a transparent or faint overlay changes with the fill and never hides, and a sticker over a heading does. Words hidden this way are left out of the contrast verdict, also when an opt-out silences their `text_occluded`.
- **Contrast:** each readable word at or above the minimum size is cut into equal cells about one line high; a cell's ratio is the WCAG contrast between the mean colour of its ink pixels in A and in B. A letter that vanishes into a stripe of its own colour has a ratio near 1; a cell with no ink (wide letter spacing) is skipped. Each cell is held to its own word's minimum (3:1 at 0.04 *S* and above, else 4.5:1), so `120 <small>fps</small>` holds the number to 3:1 and the units to 4.5:1. The block fails when its worst tenth of cells (its worst cell below ten), measured against their minimums, misses; the message reports that cell's ratio, minimum and size. Text below the minimum size is `text_too_small`'s, not contrast's.
- No verdict is reused because A alone looked the same: that would miss a scene whose hidden layers changed (live text replaced by a pixel-identical still). B and M are reused only under the fuller key in Speed below.

**Timing.**
- `line_too_brief`: each element's line is followed across samples while it shows readable text that equals the last, contains it, or lies within it once digits are ignored, so a counter, a typewriter and a per-letter entrance or exit are each one line. A line shows at least from its first to its last sample and at most between the samples around those (frame 0 and the module's end also bound it). It is reported only when even that longest extent is shorter than 0.75 × (0.5 s + 0.3 s per word): no line that might have been long enough is reported. Lines at the edge of a `--range` are not judged. Words are `Intl.Segmenter` word-like segments plus each emoji: a number with separators is one word, Chinese and Japanese are split by the ICU dictionary, and any text counts at least one.
- `dead_stretch`: a run of samples with equal capture hashes (equal pixels) and no `data-hold` marker showing, lasting more than 3 s from its first to its last sample. Equal samples can hide motion in step with the sampling (a dot pulsing every 0.25 s at 24 fps), so before reporting, the sweep captures frames a third and two thirds of the way between the run's samples (at most 16 per run, through `FrameCheck.refine`) and the run is split wherever one differs. A `data-hold` marker counts while something it covers shows: visible, on the canvas and painting text or a box; one on a hidden or off-canvas element silences nothing.
- `first_frame_empty` and `silent_film` judge the video: only when the checked module is the project's root. A chapter's first frame is usually mid-transition, and its music is usually placed by the root. A single colour allows 2 levels per channel. Audio is any `<audio>` or `<video data-audio>` in the tree (`window.__reel.media`).

**Sweep phases.** Each measured check says whether it reads pixels (`MeasuredCheck.needsCapture` in `src/checks/check.ts`). `reel check` runs all of them in one sweep (`phase: "all"`). `reel watch` runs a `geometry` sweep first, which seeks and probes the forward view only, with no captures, no determinism pass and the checks that need no pixels (layout, read time, `expect`), and adds its findings to the `fast` batch after lint; then a `pixels` sweep with the rest (determinism, contrast and occlusion, dead stretches, the empty first frame) and the pages' own findings.

**Rejected:**
- Element boxes for overlap and safe zones: the centred title in a full-frame grid cell overlaps everything. Content areas (`Range` boxes) instead of ink: tight leading reads as overflow.
- Judging contrast from CSS colours: gradient fills, opacity, blend modes, overlays and images behind the text all need pixels anyway.
- Hiding text on the forward view (slice 5's first version): writing styles there let a page that observes its DOM change later frames, and a stylesheet loses to important inline styles and `background-clip: text` layers.
- Telling glyphs apart from background by how much hiding changes them (the first version): a letter that vanishes into its background changes nothing and was taken for a gap; the mask shows ink whether it is visible or not.
- `elementsFromPoint` for occlusion: hit testing skips `pointer-events: none`, which overlays use.
- Refining a line's edges with extra seeks: the conservative bound costs nothing and never reports a line that was long enough.

**Speed.** A is cut from the forward capture rather than captured again: Chromium's fast PNG encoder filters every row with None or Up, so `decodeRegion` (`src/checks/png.ts`) inflates only the compressed prefix that holds the region's rows and sums only its columns. B and M are clipped to the region. The diagnostic view is one per worker, opened on first use and kept for all its chunks (it takes no part in the determinism comparison), and closed when the sweep ends, also in `reel watch`'s warm browsers. B and M are reused from the worker's previous sample when the region, A's pixels in it and the probe's record of every element reaching into it (box, opacity, paint order, paint, visibility, filters, glyph ink) are all unchanged: what B and M show is a function of those, and paint the probe cannot see (a video frame, canvas pixels) shows in A. A still that replaces live text is a new element and changes the key. A frame without readable text measures nothing and captures nothing extra. The probe reaches Node as one JSON string (Playwright's value serializer took ten times longer than the walk on a frame of a thousand elements), and its selectors run each query once per tree and index each parent's children once.

**Cost** (16-core machine, 8 workers, interleaved runs against `main` with slice 8): the slice 4 kind of project (`reel init` plus ten `reel add` chapters, 30 s at 1920×1080, 147 samples) takes 4.5–4.6 s against 3.4–3.5 s (+31%); 92 of 147 samples reuse B and M. Worst case, text that changes on every sample (the title-card scene, a continuous push-in, 34 samples): 3.1–3.3 s against 1.8–1.9 s. A frame of a thousand spans: 5 samples on one worker in 1.8 s against 0.9 s (the review measured 2.84 s before the probe's JSON transfer and selector index). `reel watch`'s `fast` batch, with the geometry sweep, arrives 337 ms after a save on the three-chapter viewer fixture (41 ms with lint alone).

### Finding catalog

**Chosen:** the v1 codes. Thresholds scale with the frame's short side *S* (1080 at 1920×1080). "Persist" is the minimum span a sampled finding must last to be reported.

**Sampling:** 4 samples per second, plus each module's start, midpoint and last frame, plus each `appearsBy` time (see Motion assertions). `--samples <per-second>` and `--at` override. The determinism check runs on every sampled time. Every sample is a frame time *n* / fps, the frame on screen at the requested time, so it shows exactly a frame `render` produces. A module's frames are its window cut by its ancestors' windows. `--samples` must be more than 0 and at most the fps (every frame); the grid is built from frame indices, so its cost is bounded by the frames in the range. `--range a,b` keeps the grid (rate and module frames) to [a, b) and adds the range's first frame. `--at` gives exactly those times and cannot be combined with `--samples` or `--range` (exit 2). A seek that throws is a `runtime_error` at that sample, and the other samples are still checked.

**The sweep is the interface for measured checks** (`src/checks/check.ts`; slice 5 adds layout, contrast, timing and `expect` checks as `FrameCheck`s, without a second pass over the frames):

```ts
type FrameCheck<D> = {
  name: string;
  // On the worker, once per sampled frame, while the forward view shows it.
  frame?(frame: Frame): Promise<{ observations?: Observation[]; data?: D }>;
  // After the sweep: more times to capture before `sequence` (dead stretches look between samples).
  refine?(frames: { t: number; hash: string; data?: D }[]): number[];
  // After the sweep, once, over every sampled frame in time order, with the hashes of `refine`'s times.
  sequence?(frames: { t: number; hash: string; data?: D }[], extra: { t: number; hash: string }[]): Observation[];
};
type Frame = {
  t: number;
  png: Buffer | undefined;              // the forward view's capture of t; none in a geometry sweep
  view: View;                           // the forward view; checks only read it
  probe(): Promise<ProbedElement[]>;    // src/runtime/probe.ts, walked once per frame however many checks ask
  diagnostic(): Promise<View>;          // a third view of the chunk, seeked to t, for measurements that change the page
  signal: AbortSignal;
};
type View = {                           // src/browser/session.ts
  seek(t): Promise<void>;
  screenshot(clip?: Rect): Promise<Buffer>;  // the page as it is now, no seek; only `clip` when given
  probe(): Promise<ProbedElement[]>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
  close(): Promise<void>;
};
```

`hash` is the SHA-1 of the forward capture: equal hashes are equal pixels. A check whose `frame` or `sequence` throws is a `runtime_error` naming the check, at that time, and the other checks and samples go on. Observations merge into spans with `mergeSamples`; the catalog's persistence applies.

| Code | Source | Severity | Rule | Persist |
|---|---|---|---|---|
| `nondeterministic_api` | lint | error | `Date.now`, `new Date()`, `performance.now`, `Math.random` (use `ctx.random`) | – |
| `bare_import` | lint | error | an import specifier that is not a relative path | – |
| `timer_or_raf` | lint | error | `setTimeout`, `setInterval`, `requestAnimationFrame` | – |
| `css_transition` | lint | error | any CSS `transition` | – |
| `media_playback_call` | lint | error | `autoplay`, `.play()`, `.pause()`, `currentTime` writes | – |
| `gsap_loaded_by_module` | lint | error | a module loads GSAP itself | – |
| `external_url` | lint | error | `http(s):` in `src`, `href`, `url()`, `@import`, `import` | – |
| `missing_file` | lint, runtime | error | a referenced project path does not exist; at runtime an image, video or audio file the page or the mix cannot find | – |
| `scene_export_invalid` | lint, check | error | `scene.js` default export is not a `Scene`, `duration` ≤ 0, or no `duration` and no `<reel-scene>` to derive it from; at check, an `expect` export that is not an array of assertions | – |
| `module_cycle` | lint | error | a module mounts itself through its children | – |
| `module_markup_invalid` | lint | error | a `<reel-scene>` without a `src` inside the project (lexically or through a symlink), inside another `<reel-scene>`, inside `<svg>`/`<math>` or inside `<select>`, with a `start` or `overlap` that is not seconds ≥ 0, or with `overlap` on the first child or longer than the previous child; a `<video>` or `<audio>` whose `data-start`, `data-offset` or `data-volume` is not a number ≥ 0, or that has `<source>` children but no `src` | – |
| `inline_event_handler` | lint | error | an `on*` event attribute in module markup; it runs outside `build` and `seek` | – |
| `host_animation` | lint | warning | a module's own `:host` rule sets `animation`; it would run on the parent's clock (see Authoring model: Children play back to back) | – |
| `font_not_declared` | lint | warning | `font-family` with no `@font-face` and not a generic family | – |
| `layout_property_tween` | lint | warning | tween of `top`, `left`, `width`, `height`, `margin` | – |
| `runtime_error` | runtime | error | uncaught exception or rejected promise in the page | – |
| `media_unreadable` | runtime | error | an image, video or audio file exists but does not decode, an audio stream has no samples, a video ends before a frame it must show, or a `<video data-audio>` has no sound | – |
| `animated_image` | runtime | error | an image (GIF, APNG, animated WebP or AVIF, animated SVG) has more than one frame; it would play on the browser's clock | – |
| `image_external_resource` | runtime | error | an SVG shown as an image references another file, which browsers never load for it | – |
| `network_request_blocked` | runtime | error | see Rendering: Only the project and the runtime are reachable | – |
| `nondeterministic_frame` | determinism | error | two seek paths to *t* give different pixels | – |
| `text_overflow` | layout | error | a text block's ink reaches outside its own padding box (beyond 0.3 em above or below) | 0.2 s |
| `text_overlap` | layout | error | ink of two different text blocks, or of two lines of one block, intersects by 15% of its height or more | 0.5 s |
| `text_occluded` | contrast | error | an element painted later hides a quarter or more of a word's ink (a glyph mask and pixels confirm) | 0.5 s |
| `clipped_by_ancestor` | layout | warning | text partly cut by an ancestor whose `overflow` clips on that axis | 0.5 s |
| `out_of_canvas` | layout | warning | text, or an image that neither bleeds across a whole edge nor past two opposite edges, partly outside the canvas | 0.5 s |
| `outside_safe_zone` | layout | warning | text outside the centred 80% box; an image reaching into the outer 5% without bleeding off that edge | 0.5 s |
| `text_too_small` | layout | warning | font size on screen (after transforms) < 0.026 *S* | – |
| `low_contrast` | contrast | warning | WCAG ratio < 4.5 (< 3 for text ≥ 0.04 *S*) between the glyphs as shown and the background measured from a capture with the text hidden | 0.5 s |
| `line_too_brief` | timing | warning | text readable < 0.75 × (0.5 s + 0.3 s per word), even at the longest the samples allow | – |
| `dead_stretch` | timing | warning | no pixel change for > 3 s, also between samples, with no visible `data-hold` marker | – |
| `first_frame_empty` | timing | warning | the video's frame 0 (root module only) is a single colour | – |
| `silent_film` | timing | info | the video (root module only) is longer than 15 s with no audio | – |
| `expect_failed` | assertions | error | an `expect` assertion fails | – |
| `expect_selector_invalid` | assertions | error | an `expect` selector matches zero or several elements | – |
| `unexpected_change` / `expected_change` | diff | warning / info | see Checks: `reel diff` compares against a git revision | – |
| `diff_needs_git` | diff | error | not in a git repository | – |
| `reel_outdated` | lifecycle | info | CLI newer than `reel.json`'s `"reel"` | – |
| `cli_outdated` | lifecycle | warning | `reel.json`'s `"reel"` newer than the CLI | – |
| `word_timestamps_unavailable` | audio | info | `whisper-cli` not on `PATH`, or no model (`--model`, `REEL_WHISPER_MODEL`) | – |

Text pairs from two different modules are not compared for `text_overlap` or `text_occluded` inside a declared `overlap` window; a transition is meant to show both.

Opt-outs: `data-allow-overflow` silences `text_overflow`, `clipped_by_ancestor`, `out_of_canvas`, `outside_safe_zone`; `data-allow-overlap` silences `text_overlap`, `text_occluded`; `data-hold` on a module or element silences `dead_stretch` within it. Each applies to the element and everything inside it in the flat tree, a module's host included (`<reel-scene data-hold>`); on either text of a pair, or on the covering element, it silences the pair.

The measured codes are decided as described in What the measured checks measure.

**Rejected:** leaving codes and thresholds to the implementer: the catalog is the agent's whole vocabulary and must be stable.

**Why:**
- Thresholds follow broadcast safe areas (90/80), WCAG AA, and the read-time rule in Project lifecycle: Instructions teach only verifiable rules.
- Static rules stay few; the determinism check covers the rest.

## Agent surface

### CLI with JSON output

**Chosen:** a `reel` CLI. Every command supports `--json`; every finding carries a `fix` field where one applies.

**Rejected:** an MCP server, alone or alongside the CLI.

**Why:**
- Works with every agent and in scripts with no setup.
- Watch mode covers the warm-browser benefit an MCP server would bring.

### `reel` ships instructions, never runs agents

**Chosen:** anything that needs an agent is a printed brief, not a CLI feature. `reel guide <topic>` prints Markdown to stdout; v1 topics: `review`, `findings` (the finding catalog for the agent; see Project lifecycle: Instructions teach only verifiable rules), and one per kind of asset: `sound-effects`, `voiceover`, `icons`, `fonts`. `reel guide` with no topic prints an index, one line per topic saying when to read it, and exits 0; an unknown topic exits 2 and names the topics. Each guide opens with front matter, `---`, `description: <when to read it>`, `---`, which feeds the index and is not printed with the brief. The authoring agent starts its own subagent with the review brief.

**Rejected:** a `reel review` command that bundles and drives a reviewer: users run different coding agents, and `reel` should not build its own.

**Why:**
- User requirement: `reel` is tooling for whatever agent the user has.

### Assets come from named sources, through guides

**Chosen:** the agent fetches the few assets a video needs itself, from sources whose licence permits commercial use, guided by one `reel guide` topic per kind of asset. `reel` ships no asset files and no command that searches, downloads or synthesises.

| Kind | Source | Guide |
|---|---|---|
| Sound effects | Openverse audio search, anonymous, CC0 and CC BY only, licence re-checked per result | `sound-effects` |
| Voiceover | Kokoro-82M run locally by sherpa-onnx v1.13.8; Gemini TTS, then OpenAI TTS, when the user has a key | `voiceover` |
| Icons | Lucide only, inlined as SVG | `icons` |
| Fonts | Inter, Source Serif 4, JetBrains Mono (SIL OFL 1.1), variable files pinned to a release, in `shared/fonts/` | `fonts` |
| Images, footage, music | only what the user provides; never downloaded or generated | – |

- **Progressive disclosure.** The `AGENTS.md` block holds a pointer of one paragraph: read the topic for an asset before fetching it, never download or generate images, footage or music, and record every fetched or generated file in `assets/CREDITS.md`. Each guide carries the detail for one kind of asset only: the request, how to read the result, how to choose, where to save, how to place, the credit row, and what to do when the source fails (say so and go without; never substitute an unlisted source).
- **Credits.** `assets/CREDITS.md`, user-owned, is a Markdown table, one row per file: `| File | Title | Creator | Licence | Source |`; generated speech names provider, model and voice in Creator. `grep 'CC BY' assets/CREDITS.md` lists what must be credited where the video is published; the guides tell the agent to say so, and to say that an OpenAI voice must be disclosed as AI-generated.
- **The local voice is pinned to sherpa-onnx v1.13.8.** v2 removed the espeak-ng fallback and silently drops every word missing from Kokoro's lexicon (digits, plurals, names) while exiting 0; v1.13.8 speaks them. Its espeak-ng is GPL-3.0, which constrains redistributing the tool, not using its audio. The binary is the prebuilt shared build (20–28 MB) plus the 349 MB model, cached under `${XDG_CACHE_HOME:-~/.cache}/sherpa-onnx-kokoro`; on 4 CPU threads it speaks a 6 s sentence in about 3 s.
- **`reel doctor` does not report the TTS tool.** `reel` never runs it, and the guide's install step checks for it itself.

**Rejected:**
- Bundling sound files: Pixabay's licence, which HyperFrames' bundled set relies on, forbids distributing files standalone, and a curated CC0 set would still need upkeep.
- Music sources or music generation, image, 3D and video generation, and other icon or logo sets: user decision. A brand logo is used only when the user provides it.
- `kokoro-onnx` through `uv`: speaks the same model, but needs Python and a script the agent writes each time, and ran slower (4.4 s against 2.9 s for one sentence).
- Asset commands (`reel sfx`, `reel tts`): `reel` would then wrap third-party services whose terms and endpoints change.

**Why:**
- User requirement: the user does not fetch assets by hand, and pays context only for the kind of asset at hand (the index costs 7 lines; a guide 70–145).

### The reviewer returns ranked, actionable notes

**Chosen:** `reel guide review` tells the reviewer to read the `snapshot --review` sheets and return one line per problem, `P0 · t=4.2s · <module> · <problem> → <exact change>`, ranked P0 (breaks the video: unreadable, wrong, broken), P1 (weakens it), P2 (polish), P0 lines first. The rank leads each line so it survives when the author copies a line out. No scores. The brief is `templates/guides/review.md`.

**Rejected:** free-form prose: easier to write, harder for the authoring agent to act on.

**Why:**
- The authoring agent can work through the list line by line.

### `reel watch` re-checks only what changed

**Chosen:** on a save, `reel watch` re-runs lint and check for the modules whose files changed, each on its own. A change to `reel.json` or `shared/` re-checks everything. Each run reports in two batches: lint and geometry findings (no pixel capture) first, within a second; then the pixel-based findings (determinism, contrast, dead stretches) as they finish. Each JSON line carries `"phase": "fast" | "pixels"`.

**Rejected:** re-checking the whole video on every save: catches cross-module effects, but slows down as chapters are added.

**Why:**
- Keeps the sub-second target as the project grows; cross-module effects are caught by `reel check` on the root.

How it works (slice 8, `src/watch/`):
- **Output.** The first line is `{ "viewer": "<url>" }`. Then one `{ module, phase, findings }` line per batch, `module` being the checked module's path (`.` for the root, as in every command's output) and times in its own seconds. A save that cannot be used prints `{ error }` and changes nothing: an invalid `reel.json` keeps the last valid settings until the next save.
- **What is checked.** On start, the watched module as a whole. On a save, each module whose files changed, alone, as `reel check <module>` would. A change to `reel.json` or to a shared stylesheet (or a file it imports) checks the watched module as a whole again and reloads every viewer.
- **Phases.** `fast` is `reel lint` on the module (milliseconds); `pixels` is `reel check`'s sweep (`sweepModule` in `src/checks/check.ts`) and what its pages report, with lint's boot failures not repeated. The seam is `Checker` in `src/watch/check.ts`: check one module, report each phase once. Since slice 5, `fast` is lint plus a `geometry` sweep (seek and probe only, the checks with `needsCapture: false`: layout, read time, `expect`; see Checks: What the measured checks measure), and `pixels` the capture sweep with the rest; a boot failure both sweeps hit is reported once, in `fast`.
- **Warm browsers.** `--workers` Chromium processes (default: 4, or half the CPUs if fewer) stay open for the whole watch; each sweep opens its sessions as contexts in them (`openSession` with a shared browser, `withPool` with `warm`), so a check pays for page loads, not for starting Chromium. A browser that crashed is replaced before the next check.
- **Which modules a file touches** (`src/watch/deps.ts`), read without a browser from the watched tree: each module's `scene.html`, `scene.js` and every file they reach, read by `ProjectRefs` as `reel diff` reads them (see Checks: `reel diff` compares against a git revision); only the fallback for unreferenced files differs. A file several modules use touches each. The watched module stays watched while its `scene.html` is missing, so restoring it re-mounts and re-checks it. A `<reel-scene>` whose module does not exist yet makes its parent the user of that module's `scene.html` and `scene.js`, so creating the module re-mounts and re-checks the parent. A file no module references but whose extension is an asset's (a URL built at run time) touches the deepest module directory holding it, other than the root; anything else (editor swap files, notes) touches nothing. `.reel/`, `.git/` and `node_modules/` are not watched. The index is read again after every batch, after the viewer has been told.
- **Saves.** `fs.watch` with `recursive: true` (Node 24 on Linux and macOS), which follows new and deleted directories; an editor's atomic rename reports the final name. Changes with less than 30 ms between them are one batch.
- **One run per module.** A save during a module's check aborts it (`PoolOptions.signal` stops the sweep's work) and starts the next once it has stopped, so batches of one module never interleave. Checks of different modules run at once, in the same browsers.
- **Shutdown.** SIGINT, SIGTERM and SIGHUP (the terminal closing) stop the watcher, abort the checks, close the browsers and the viewers' sockets, end a running draft render, and close the server before the process exits; so does an error writing to stdout, when the reader of the lines has gone (an agent's process ended), on the next line written. Noticing sooner would need polling the pipe: Node exposes no event for a pipe's reader closing while nothing is written, and a probe write would put blank lines into the output.

Measured in slice 8 on the multi-chapter fixture (`test/fixtures/viewer`, 640×360 at 30 fps, three chapters and a nested module, 2 workers): the `fast` batch for a saved chapter is printed 41 ms after the save (337 ms in slice 5, with the geometry sweep in it); its `pixels` batch about 0.7 s after it. Over 600 saves, five a second, the watch process's resident memory rises from 200 MB to 417 MB in the first 250 and stays there.

### A live browser viewer for the user, served by `reel watch`

**Chosen:** `reel watch` serves a read-only viewer at a local URL (printed on start, and in its first JSON line as `{ "viewer": "<url>" }`) alongside the findings it prints for the agent. The user starts it once, or the agent starts it in the background and passes on the URL. No editing.

**Rejected:** a separate `reel preview` command: two processes, two warm browsers, and the viewer could not show the agent's findings.

**Why:**
- User requirement: feedback without waiting for a render speeds up iteration.

The viewer is served at `/` (it redirects to `/__reel/viewer/`) by the same server as the pages, on a free loopback port unless `--port` names one. Security, since the server runs as long as the user leaves it (slice 8):
- Loopback only, and only requests addressed to the server by its own `Host` (see Rendering: Only the project and the runtime are reachable).
- The WebSocket accepts only an upgrade whose `Origin` is the server's own: a page on another site may open a WebSocket to localhost, and browsers send no preflight for it.
- The draft-render endpoint takes only a `POST` of JSON from the server's own `Origin`, and only a module path of the watched tree whose `scene.html` is, when the request arrives, a file inside the project (the shared containment check). One render at a time: the slot is taken before the request is read and freed only when its own render ends; a second request gets `409` with `busy`, which the viewer shows. It runs the built CLI as `reel render <module dir> --draft` without a shell, into a fresh directory (`mkdtemp`) inside `.reel/cache/drafts/`, every component of which must be a real directory, not a link, and publishes the MP4 as `.reel/cache/drafts/<module>.mp4` by rename. Nothing else runs.
- **Trust.** The viewer runs the project's code with the viewer's own authority: a module can reach the viewer's document and its endpoints. That is deliberate. The project is the user's own code, written by their own agent on their own machine, and the viewer's origin can do nothing more than read the project and render a draft of one of its modules, which that code's author can already do from the shell; a second origin would put every seek behind an asynchronous message. The server's protections are against other websites and other hosts, not against the project, and no endpoint of the viewer's origin may do more than read or render inside the project.
- Path containment is the server's, unchanged.

### Viewer features

**Chosen (v1):**
- Play/pause, scrubber, frame-step with ←/→.
- Timeline bar with module blocks by name.
- Findings panel; clicking a finding seeks to its time and outlines the element.
- Module picker to preview one module alone.
- Reload on save, keeping the current time.
- Copy-reference button: copies `t=4.2s · chapters/02-problem` for pasting into feedback to the agent.
- Audio: `<audio>` and `<video data-audio>` play in sync with playback and resync on every scrub.

**Rejected:** a bare player without findings or copy-reference: the user's feedback would be less precise than the agent's own checks.

How they work (slice 8, `src/viewer/`):
- **Transport.** Space plays and pauses; ←/→ step one frame, with Shift one second; Home and End. The timeline under the stage is the scrubber: dragging anywhere on it seeks. It shows a ruler with a mark per finding that has a time, and a block per mount below the shown module, one row per nesting depth, named by the last part of its path. A paused viewer shows a frame the render encodes: a paused seek, a step, a scrub or a click on a finding goes to the nearest frame (`nearestFrame` in `src/runtime/frames.ts`, as `snapshot` rounds) and seeks exactly its `n / fps`. A background tab gets no animation frames, so the transport pauses when the page is hidden; the sound would otherwise play on past its cuts.
- **Findings** are the latest batch of every checked module, kept by the server so a viewer opened later has them, and what the viewer itself sees: a module that does not mount, a page error, a seek that throws, a blocked request. A batch's times move by the start of the checked module's first mount in the shown tree; a finding of a module that is not in it lists without a time. A `fast` batch of a module drops the findings that earlier batches of other modules (the first check of the whole tree) reported in its own `scene.html` and `scene.js`. Clicking a finding seeks to its start and outlines the elements `resolve(module, selector)` names in the module that owns its `file`, else that module's host, and its `rect`, all measured in the composition's own document; of a module mounted twice, the mount showing at the finding's time (`mountAt` in `src/viewer/mounts.ts`). Outlines follow the elements on every seek. After an update, the viewer's own findings (mount errors, page errors) of re-mounted subtrees and of modules no longer mounted are dropped, and the server drops batches of modules that left the tree, also one that arrives after its module left (a check of a chapter whose `scene.html` was just removed).
- **Module picker:** every module of the watched tree; the shown module loads alone, in a fresh page. The module and frame index (`#module=…&f=…`; a rounded time could name the frame before) are kept in the URL's fragment, so a reload, or a `reel.json` change, comes back to the same frame.
- **Copy reference** copies `t=<s>s · <module>`: the paused frame's time in the shown module's seconds, as `reel snapshot <shown module> --at` reads it, and the deepest module showing then (`.` for the root).
- **Audio** plays in the viewer's own document, from one element per track, placed by `audioTracks` (`src/media/clips.ts`) exactly as the render's mix places it; each is started at its point and corrected when it drifts more than 80 ms from the transport, so a scrub resyncs it. The page's `<audio>` elements never play, and its `<video>` elements stay muted. `data-volume` above 1 plays at 1. Frame-exact playback is silent: it does not keep real time.

### The viewer is snappy: live DOM, real-time playback

**Chosen:**
- The viewer runs the composition live in the user's browser (same runtime, same `seek`); nothing is screenshotted or encoded for preview. The stage is CSS-scaled to fit the window.
- Playback is real time and drops frames when a frame takes too long; a "frame-exact" toggle steps every frame instead.
- On save, only changed modules are re-mounted and rebuilt, not the whole page; a change to `reel.json` or `shared/` reloads everything.
- `<video>` plays natively during playback and seeks by `currentTime` when scrubbing; the extracted-frame swap (see Media: Video) is used only for capture, where determinism matters.
- A "draft render" button runs `reel render --draft` on the selected module and plays the MP4 in the viewer, for scenes too heavy to play live.

**Rejected:** frame-exact playback only: looks sluggish on heavy scenes. Streaming captured frames from the headless browser: slower and lower fidelity than running the page locally.

**Why:**
- User requirement: the viewer must be snappy and fast; resolution may be compromised for speed.

**Constraint:** targets: viewer update under 200 ms after a save to one module; scrub shows the new frame within one display frame on a typical scene.

How it works (slice 8):
- **The composition runs in a same-origin iframe** that loads the page capture loads, as `/__reel/page?live=1&module=<path>`: `capture: false` and `live: true` in its boot JSON. Its document is capture's: the runtime links shared stylesheets into it for `:root` tokens and hoists `@font-face` rules into it, and none of the viewer's styles or key handlers reach it (the iframe takes no pointer events or focus). Same origin, so `seek` is a direct call on the iframe's `window.__reel`, not a message: a seek's DOM changes are done before the next paint. Rejected: the composition in the viewer's own document, which would put the viewer's CSS in its cascade and its `:root` beside the project's tokens, for no gain in latency.
- **Seeks** coalesce: while one runs, later requests replace each other and only the latest runs next, so a slow frame drops the ones in between. Real-time playback seeks the wall-clock time on every display frame; frame-exact playback seeks each frame in turn once the previous one is drawn and its time is up.
- **What the page does differently** (`src/runtime/live.ts`, imported before anything else, acting only in a `live` page): time stands still as Playwright's clock holds it in capture. `Date` is 0, `performance.now()` is 0, and `setTimeout`, `setInterval`, `requestAnimationFrame` and `requestIdleCallback` never call back. A module that breaks the lint rules therefore shows in the viewer what the render will show, not motion the render would lack. The network: the server sends the page a content security policy that allows only its own origin (plus `data:` and `blob:`, inline styles and `eval`, as capture allows); each URL it blocks is listed in the viewer as `network_request_blocked`, as capture reports it. A page error after the build is a `runtime_error` in the panel.
- **Video:** each `<video>` (`LiveVideo` in `src/runtime/media.ts`) is hidden outside its clip as in capture, plays natively while the viewer plays (`ReelPage.setPlaying`), is corrected when it drifts more than 0.25 s, and otherwise is paused and set by `currentTime` on every seek. Hiding a module stops the videos of its whole subtree, which no seek reaches while hidden, and pausing the transport stops every video.
- **Hot update** (`ReelPage.update`, `remount` in `src/runtime/mount.ts`, `src/viewer/hot.ts`): `reel watch` pushes the modules a save touched and a new version number over the WebSocket; the viewer re-mounts every mount of them, a changed module with its subtree. Each re-mounts into the same host element, so the parent's tweens and selectors still reach it, with a fresh shadow tree whose URLs carry the version (`/__reel/v/<n>/<path>/`, served as `/<path>/`): `scene.js`, every script it imports, its stylesheets and images are new to the browser, which otherwise hands back the cached ES module. Then every ancestor is placed again, children before parents, so a new duration moves every later sibling and changes a derived parent duration and the root's. Updates run one at a time; saves that arrive meanwhile merge into one. A module that fails to mount leaves its host empty, and the viewer shows its finding over the stage; the next save that touches it mounts it again. A page whose boot failed has nothing to re-mount into, so any update loads it again. A shared helper imported by a re-mounted module and an untouched one is two module instances from then on; a full reload makes it one again. A re-mount releases what the old subtree held: its GSAP timelines are killed, its image observers disconnected, its videos forgotten, and its hoisted `@font-face` rules dropped (`dropFontFaces`; each hoisted rule records every mount that declares it, so one another mount still declares stays). The server keeps module styles per directory, so reading an edited `scene.html` again drops the styles it no longer holds. Measured: after 50 re-mounts the page holds the same font rules, adopted sheets, GSAP timelines, DOM nodes and event listeners as a fresh load (`test/remount.test.ts`); the heap grows about 11 kB per re-mount, the browser's module map keeping each version of `scene.js`, which cannot be unloaded. With the viewer open over 200 saves, its heap grew 3.1 → 4.0 MB with DOM nodes and listeners back to their start.
- **Draft render** shows the MP4 over the stage with the browser's own controls, until closed.

Measured in slice 8 in headless Chromium through Playwright on the multi-chapter fixture (`test/viewer.test.ts`, on a 16-core machine while the suite ran): a save to one chapter is on screen 44–50 ms after the file is written (30 ms of it the save debounce), with the time kept and no page reload; a duration change that moves the later chapters takes the same. During a drag across the timeline, seeks take 0.3 ms median, 0.6 ms at the 95th percentile and 1.4 ms at most, so each new frame is drawn before the next display frame. A draft render of a 2 s chapter plays 1.3 s after the click.

## Implementation

### TypeScript on Node with Playwright

**Chosen:** TypeScript, Node 24 (ESM only), Playwright (Chromium). Tooling: Vite for bundling, Vitest for tests, Oxlint for linting, Oxfmt for formatting, `tsc --noEmit` for types, npm as package manager. GitHub Actions runs lint, types and tests on every pull request.

**Rejected:** Python with Playwright: the in-page helper, layout audit and lint parser must be JavaScript anyway, so Python would split the codebase in two.

### Tests run real Chromium and FFmpeg, several files at once

**Chosen:** `npm test` is the only gate (`npm run check` adds lint, format and types), so it must pass every run, on an idle machine and under load. Rules the suite keeps (`vitest.config.ts`, `test/build.ts`, `test/temp.ts`):
- **Two groups.** Files run a quarter as many at a time as there are CPUs (four on 16); the files that time something against the wall clock (`viewer`, `watch`, `lint`, `audio`, `sample`: a save on screen, a fast batch, a scrub, lint over 200 modules, audio analysis) run afterwards, one at a time, so their numbers measure `reel` and not the other files. Each judges the best of several measurements (five saves, three lint runs), since on a shared machine a single one can measure the neighbours' load. More at once only queues on the CPU: most files keep about four processes busy (Chromium workers, FFmpeg, the CLI).
- **Two workers.** A command a test runs gets `--workers 2` unless the test is about the count (`withWorkers` in `test/reel.ts`); the default, half the CPUs, starts eight browsers per command. Frames are small (320×180) unless the assertion is about size or a threshold that scales with it.
- **Temporary directories.** The global setup makes one directory for the run (`reel-suite-<pid>-*`, removed by its teardown; one left by a killed run is removed by the next run once its process is gone). Each test file gets its own inside it as `TMPDIR`, so the CLI, FFmpeg and Chromium it starts write there too; it is removed when the file ends, pass or fail, and a `reel-*` entry a command left in it fails the file. Tests make directories with `tempDir`, never `mkdtemp` in the system temp directory. Fixtures under `test/fixtures/` are read-only, since files running at once share them: a test that edits one copies it first, and the run fails if anything appears there.
- **Conditions, not delays.** A test waits for the state it needs (a viewer element, a watch line, a file), bounded only by the test timeout; it never sleeps a fixed time hoping the state has arrived. A test that changes a shared fixture copy restores it in a `finally`, so one failure does not cascade into the next tests. No retries.

**Why:**
- A flaky or slow gate gets ignored; the suite's time and reliability are part of the product's speed requirement.

### One npm package; FFmpeg and Chromium from the system

**Chosen:** a single npm package. The in-page runtime and the viewer are bundled with Vite and served to the page. FFmpeg must be on `PATH`; Chromium comes from `npx playwright install chromium`. `reel doctor` reports both, plus optional whisper.cpp and the size of the project's cache. Runtime dependencies: Playwright, and parse5, the HTML standard's parser, so markup read without a browser parses as Chromium parses it (a hand-written scanner diverged in slice 2's review). Lint adds `oxc-parser` (JavaScript AST, the Oxc parser the toolchain already uses) and `css-tree` (a fast, tolerant CSS parser with source positions).

**Rejected:** a monorepo of runtime, checks and CLI packages: pays off only if someone consumes the runtime without the CLI.

## Naming

### Name the project `reel`

**Chosen:** `reel`; CLI binary `reel`; repository `glattziehen/reel` (private), cloned at `~/code/reel`.

## Interfaces

### CLI

Every command accepts `--json`, except `guide`, which prints Markdown (exit 2). Those that work on a module (`lint`, `check`, `inspect`, `snapshot`, `diff`, `watch`, `render`) take an optional module directory (default: the current directory) and walk up to the nearest `reel.json`; a directory without `scene.html` is not a module: exit 2. Exit code 1 when any `error` finding exists, else 0. Exit code 2 when the command cannot run: bad flags, no `reel.json`, an invalid `reel.json`, FFmpeg missing; with `--json` it prints `{ error: string }`. A command that must stop because of findings (for example a module whose `build` throws) prints `{ findings: Finding[] }` and exits 1. SIGINT, SIGTERM or SIGHUP end a command at once with exit code 128 + the signal number (`watch` instead shuts down cleanly, exit 0): Playwright's exit handler kills the browsers, and the temporary directories the command made (`src/temp.ts`: render segments, whisper's WAV, snapshot and diff staging) are removed. Only SIGKILL leaves one behind. The module path of the root is `.` in every output.

| Command | Purpose | Key flags | `--json` output |
|---|---|---|---|
| `reel init [dir]` | Scaffold or refresh a project; see Project lifecycle. Refuses (exit 2, nothing written) inside another project, on broken markers, an invalid `reel.json`, a project from a newer `reel`, or a path taken by something else | | `{ changes: { path, action }[] }`, sorted by path; `action` is `created`, `updated` or `unchanged` |
| `reel add <dir>` | Scaffold a module (`templates/module/`), insert it into the parent sequence. The parent is the nearest ancestor directory with a `scene.html`. Inserts after the `--after` sibling (a module directory, like `<dir>`, which must be a child of a `<reel-sequence>`; with several sequences it picks the sequence), else at the end of the parent's only sequence; a parent without one gains one at the end of its markup, and one with several needs `--after`. Insertion is at parse5 source offsets, with the file's own line ending and indentation; the parent's markup is otherwise unchanged byte for byte. Concurrent calls on one parent take turns on a lock file (`scene.html.reel-lock`), each re-reads the parent inside it, and writes it through a temporary file and a rename. The lock (`src/project/lock.ts`, shared with video extraction) is created atomically with its owner's host, pid and a token, refreshed by its holder every 7.5 s, and released only by that owner; it is stale when the owner's process on this host has died, or when it has not been refreshed for 30 s (an empty file, another host's lock, a pid now used by an unrelated process). A caller waits 10 s, then exits 2 with an error naming the lock. Contenders break a stale lock one at a time, under `scene.html.reel-lock.break`, rechecking it there. Before writing, the command parses the new markup and refuses (exit 2) unless the new scene sits in the intended sequence and every other scene is as before; an unclosed `<template>` before it, for example, would leave it inert. Nothing is left behind when any step fails (exit 2); a destination outside the project through a symlink is refused | `--after <sibling>`, `--duration <s>` (default 3) | `{ created: string[], parent: string }`; `parent` is the parent's module path, `.` for the root |
| `reel lint [dir]` | Static rules | | `{ findings: Finding[] }` |
| `reel check [dir]` | Lint + determinism + layout + timing + contrast + `expect` | `--samples <n>`, `--at <t,…>`, `--range <a,b>`, `--workers <n>` | `{ findings: Finding[], sampled: number[] }` |
| `reel inspect [dir]` | Text dump of frame *t*; text mode prints one aligned line per element, like siblings collapsed | `--at <t>` (required) | `FrameDump` |
| `reel snapshot [dir]` | Stills and contact sheets. At least one of `--at`, `--range`, `--review`; they combine | `--at <t,…>`, `--range <a,b> --frames <n>` (default 5, at *a* + *i*(*b* − *a*)/*n*), `--review`, `--in-parent`, `-o <dir>` (default `.reel/snapshots/<module path>/` in the project), `--workers <n>` | `{ stills: { t, path }[], sheets: string[], findings: Finding[] }`; paths absolute; `t` in the module's local seconds, moved to the frame the render shows |
| `reel diff [dir]` | Compare with a git revision | `--base <rev>` (default `HEAD`), `--at <t,…>`, `--workers <n>` | `{ findings: Finding[], images: { finding, t, path }[] }`; `finding` indexes `findings`, paths absolute |
| `reel watch [dir]` | Warm browser; re-check changed modules on save; live viewer. Runs until interrupted | `--port <n>`, `--workers <n>` (browsers kept warm; default 4, or half the CPUs if fewer) | `{ viewer }` first, then one `{ module, phase, findings }` JSON line per batch; `{ error }` for a save it cannot use |
| `reel render [dir]` | Encode MP4 (root or module) | `-o <file>` (default `render.mp4` in the current directory), `--range <a,b>` (seconds, frames with *t* in [a, b)), `--workers <n>`, `--draft`, `--crf <n>`, `--preset <name>` | `{ path, frames, seconds, findings }`; `seconds` is the video's length |
| `reel audio <file>` | Duration, peak, loudness, beats and word timestamps | `--model <path>` (whisper.cpp model; default `$REEL_WHISPER_MODEL`) | `{ duration, peak?: { t, db }, loudness?, tempo?, beats: number[], words?: { text, t0, t1 }[], findings }` |
| `reel guide [topic]` | Print a brief for an agent (v1: `review`, `findings`, `sound-effects`, `voiceover`, `icons`, `fonts`); with no topic, an index of topics with one line each on when to read it | | Markdown on stdout; `--json` is a usage error (exit 2) |
| `reel doctor [dir]` | Report FFmpeg, Chromium, whisper.cpp; text mode says how to install what is missing. Inside a project (`dir` or the current directory), also the size of its `.reel/cache/` | | `{ tools: { name, found, version?, required }[], cache?: { path, bytes } }`; `tools` for `ffmpeg`, `chromium` (the build Playwright launches), `whisper-cli`, `whisper-model` (`REEL_WHISPER_MODEL` names a file). Exit 1 when a required tool (FFmpeg, Chromium) is missing |

`--review` sheets: each module just after it starts, at its midpoint and just before it ends; a strip across every cut (−0.2 s to +0.2 s); the same beat frames at 360 px wide. Every frame is labelled with its time and the paths, from the project root (the root is `.`), of the modules showing in it; the reviewer brief relies on these labels.

How `snapshot` works (slice 3):
- **Times.** `inspect` and `snapshot` move every requested time to the nearest frame (*n* = round(*t* × fps)), so what they show is a frame `reel render` encodes, and report that frame's time. Two times on one frame give one still. A time outside the frames the page can show is exit 2.
- **`--in-parent`** loads the project root and seeks the first mount of the module (a module mounted twice is shown at its first mount). Times stay local to the module, so `--at 0` is its first frame. Any time the root shows is allowed: before the module starts, down to the root's 0 (`--at=-0.2`; `parseArgs` reads a bare `-0.2` as a flag), and after it ends, up to the root's end, which shows what follows it. On the root it is exit 2.
- **Which frames.** A module's frames are at its start + min(0.5 s, a quarter of its length), so an entrance has mostly played, at its midpoint, and as far before its last frame, so a staggered reveal shows complete before an exit (agents in the dogfood run read a half-built midpoint as broken), each within its window cut by its ancestors'. A parent's frames are kept only where no child of it shows, since they would repeat the child's and a parent's midpoint often lands on a cut. A frame two modules share is shown once. A cut is any frame inside the reviewed module's window where some mount starts or ends, other than the page's first and last. Its strip has the frames at −0.2 s and +0.2 s (rounded to whole frames, at least one frame), the last frame before the cut, the cut and the frame after; frames that coincide (at 10 fps or less) are shown once, and frames before the video's start or after its end are left out, so a strip has two to five frames. Cut rows are headed by the modules that end and start there. A module without cuts gets no cut strip.
- **Labels.** A tile's label is its time and every module showing in that frame: each active mount none of whose children is active, so both sides of an overlap are named whatever their opacity or `z-index`. On the module sheet the modules the frame was taken for come first; the rest follow in tree order.
- **Limits.** Vision models shrink a large image (Claude: beyond about 1.15 megapixels or 1568 px on the long side), so every sheet fits 1.8 megapixels for any frame shape, and a long video gets more sheets, never smaller tiles. Tiles have a fixed area: 360 000 px² on the module sheet (800 × 450 at 16:9, 450 × 800 at 9:16), so the smallest text the checks allow (0.026 *S*, 28 px at 1080p) is about 12 px on the sheet; 57 600 px² on the cut strip (320 × 180); exactly 360 px wide on the phone sheet. Each sheet takes the grid of at most 8 × 8 with the most tiles that fits, the squarest of those; a cut strip is always one row of five per cut. Every height on a sheet is fixed (a title line, two label lines per tile, two heading lines per cut), so `sheetSize` in `src/snapshot/sheets.ts` is exact and longer labels are cut. At 16:9 that is 2 × 2 module tiles, 3 cuts and 4 × 4 phone tiles per sheet; at 9:16, 2 × 2, 3 and 3 × 2. Tiles never upscale except on the phone sheet. Frames are captured at tile size (CDP `clip.scale`), so text is rastered sharp rather than resampled. Forty three-second chapters at 1920×1080 give 20 module sheets, 13 cut strips and 5 phone sheets.
- **Files.** Names carry the module and the frame, so two modules, or two frames, never share a file in one directory: stills are `still-<module>-f<frame>.png`, with the module's path percent-encoded (`.` for the root, which no encoded path can be) and the frame counted from the module's start (`f-2` before it with `--in-parent`); sheets are `review-<module>-modules-N.png`, `-cuts-N`, `-phone-N`, numbered from 1 and zero-padded to the count; `--in-parent` adds `-in-parent` before `.png`. A run writes into a staging directory inside the output directory as captures finish (stills straight from the worker; sheet tiles stay in memory until their sheet is screenshotted), then moves every file into place; if one move fails, the ones before it are removed, so a failed run leaves nothing. A `--review` run first deletes that module's sheets an earlier run left, and nothing else. The default directory is per module.
- **Speed.** Every capture, stills and tiles, is one item on the pool, and every sheet is screenshotted on the pool too (`Session.screenshotHtml`, a second page in the worker's browser). Measured on the 16-core machine of the Rendering section at the default 8 workers, 1920×1080: 12 chapters (14 sheets) take 1.5 s wall; 40 chapters (38 sheets) take 3.0 s wall, of which 0.8 s is boot and 1.2 s the 275 tile captures.

### Module (`scene.js`)

```ts
type Seekable = { duration: number; seek(t: number): void | Promise<void> };  // what every module resolves to

type SceneContext = {
  root: ShadowRoot;                   // the module's shadow root
  q: (selector: string) => Element[]; // gsap.utils.selector(root)
  gsap: typeof gsap;                  // the runtime's bundled GSAP
  tl: gsap.core.Timeline;             // paused; reel wraps it into seek
  random: () => number;               // seeded by the module path; same sequence every load
  width: number; height: number; fps: number;
};

type CustomSeek = { seek(t: number): void | Promise<void> };  // runs after ctx.tl is seeked
type Scene = {
  duration?: number;                  // seconds; omit it to end where the module's last <reel-scene> ends
  build(ctx: SceneContext): void | CustomSeek | Promise<void | CustomSeek>;
};

// scene.js
export default Scene;
export const expect: Assertion[] | undefined;   // see Checks: Motion assertions live in scene.js
```

### Markup

| Element / attribute | Meaning |
|---|---|
| `<reel-sequence>` | Plays child `<reel-scene>`s back to back. |
| `<reel-scene src="dir" overlap="s" start="s"></reel-scene>` | Mounts the module in `dir` (relative to the parent; to the project root with a leading `/`) in a shadow root. `overlap` and `start` are optional. Needs its end tag. See Authoring model: Children play back to back in a sequence. |
| `<audio src data-start data-volume>` | Placed audio, mixed at render; `data-start` in the module's local seconds. Cut at the module's end. |
| `<video src data-start data-offset data-audio>` | Footage; see Media: Video. |
| `<img src>`, CSS `background-image` | Stills; see Media: Images. |
| `data-allow-overflow`, `data-allow-overlap`, `data-hold` | Opt out of findings; see Checks: Finding catalog. |

### Page contract (root, for the renderer)

Set by the runtime once the module tree is mounted and built (types in `src/runtime/index.ts`):

```ts
window.__reel = {
  duration: number;
  fps: number;
  seek(t: number): Promise<void>;          // a module's failure rejects with an error carrying `finding`
  modules: ModuleInfo[];                   // every mount: parents before children, siblings in document order
  host(id: string): HTMLElement | undefined;   // the element whose shadow root holds mount `id`
  mountOf(node: Node): string | undefined;     // the mount whose shadow tree holds `node`; a host belongs to its parent
  probe(): ProbedElement[];                    // the current frame's rendered elements (src/runtime/probe.ts)
  resolve(id: string, selector: string): Element[];  // the elements a (module, selector) pair names
  media: MediaInfo[];                          // every <video> and <audio> once its module is built, in mount order
  useFrames(sources: FrameSources): void;      // capture only: each <video> shows extracted frames by time
  settle(): Promise<Finding[]>;                // after a seek: fonts and visible images ready; new media findings
  update(paths: string[], version: number): Promise<void>;  // viewer: re-mount these modules' mounts in place; see Agent surface
  setPlaying(playing: boolean): void;          // viewer: <video> plays natively between seeks
};

type MediaInfo = {
  mount: string;           // ModuleInfo.id
  kind: "video" | "audio";
  src: string;             // project-relative file
  start: number;           // data-start, module-local seconds
  offset: number;          // data-offset; 0 for <audio>
  volume: number;          // data-volume, default 1
  audio: boolean;          // in the mix: every <audio>, a <video data-audio>
};

type ModuleInfo = {
  id: string;              // stable mount id: the path with % and # escaped as %25 and %23, then #2, #3… for later mounts of the same module in document order
  parentId: string | null; // the parent mount's id; null for the module the page renders
  path: string;            // project-relative directory; "" for the project root
  start: number;           // second of the rendered module's time on which this mount's frame 0 falls; a whole frame
  end: number;             // start + its frame count / fps
  duration: number;        // its own duration, declared or derived
  overlap: number;         // seconds (whole frames) its window shares with the previous sibling's; 0 if none
  expect?: unknown;        // scene.js's `expect` export as written; see Checks: Motion assertions
};
```

A mount is visible in `[start, end)`, cut by its ancestors' windows. Ids are unambiguous for any legal path: an escaped path has no `#`, so `box#2` (the second mount of `box`) and `box%232` (a directory named `box#2`) differ. They are the same on every page load and pool worker, and adding a mount of another module does not change them. Findings may store them. In-page code imports `hostOf` and `mountOf` from `src/runtime/registry.ts`; `page.evaluate` callers use `window.__reel.host` and `window.__reel.mountOf`. `Session.probe(t)` seeks like `capture` and returns `probe()`; the layout and timing checks extend `ProbedElement` and that walk rather than writing their own. `resolve` (`src/runtime/registry.ts`) is the one way back from a `(module, selector)` pair, as `inspect`, findings, `expect` and the viewer write it, to elements: `:host` is the module's host element, any other selector is matched in the module's shadow root. When the tree cannot mount, the runtime sets `window.__reelFindings: Finding[]` instead, and the session reports them. `Pool` and `Session` carry `modules` for the CLI side.

### `FrameDump` (`reel inspect`)

```ts
type FrameDump = {
  t: number;                            // the frame nearest the requested time
  elements: {
    module: string;                     // mount id (`card`, `card#2`); `.` for the project root
    selector: string;                   // resolve(module, selector) names exactly this element
    text?: string;
    rect: { x: number; y: number; w: number; h: number };  // whole canvas pixels
    opacity: number;
    z: number;                          // paint order among the rows, 0 at the back
  }[];                                  // one per element that paints something visible, in paint order
  findings: Finding[];                  // from the page: blocked requests, errors
};
```

`module` is the mount id, not the path, so two mounts of one module are told apart; the id is the path, `%` and `#` escaped, for a module's first mount.

The probe (`src/runtime/probe.ts`) records the frame; `inspect` derives rows from it (`frameDump` in `src/snapshot/inspect.ts`), and the layout and timing checks reuse the same walk. Decided in slice 3:
- **The walk** follows the flat tree from the stage: into every module's shadow root, and through slots to their assigned nodes (or fallback content). It skips subtrees under `display: none`, which covers inactive modules, and under a composited opacity below 0.01, its own times every ancestor's across shadow boundaries. It records every other element with a box: its own text nodes and child elements in order (`content`), whether it is inline and adds only text to its parent's line (inline, not replaced, not positioned, no stacking context, own opacity 1, no box paint), its box paint (image, background, border), its `visibility`, `rect`, the part of `rect` inside the canvas and every clipping ancestor (`visible`), composited `opacity`, `z`, `selector`, and its sibling group with that group's size. Elements inside an authored shadow root that is not a module's are not recorded, since no module selector reaches them; their text and children count for the nearest recorded ancestor, which is where slotted light content lives.
- **Clipping** is to the padding box of an ancestor whose `overflow` is not `visible`, inset by its borders, and follows containing blocks: it clips in-flow descendants, absolutely positioned ones only when it is positioned or contains fixed descendants, fixed ones only when it contains fixed descendants (see the stacking list below).
- **A row** is an element that is not folded into its parent, is `visibility: visible`, has a border box of non-zero size with some part visible, and paints text or a box. An inline element is folded into its parent, text and all, when both have the same `visibility`, so `<p>a <b>b</b></p>` is one row with text "a b"; a visible child of a `visibility: hidden` parent is its own row. Images are `img`, `svg` (as a whole), `canvas`, `video`, `iframe`, `object`, `embed`; backgrounds are a non-transparent colour or any image; borders count when they have width, a style and a colour. Wrappers that paint nothing and pseudo-elements are not rows. A module's host is a row of the module it hosts, selector `:host`, when its `:host` rules paint (a chapter's background).
- **`rect`** is the border box's axis-aligned bounds after transforms, unclipped, in canvas pixels; `opacity` is the composited opacity to two decimals.
- **`selector`** names exactly one element through `resolve`: a unique `#id`, else a unique single class, else unique tag plus all classes, else the parent's selector, ` > `, and tag plus classes (or `tag:nth-of-type(k)` when siblings share them), anchored at `:host` at the top (`:host > div:nth-of-type(2)`; Chromium's `shadowRoot.querySelectorAll` accepts `:host` there, checked in slice 3). JSON has one row per element; nothing is merged.
- **`z`** follows CSS 2.1 Appendix E: a stacking context paints as a unit at its `z-index`; within one, in-flow content first, then positioned elements and `z-index: 0` contexts in tree order, then positive `z-index`. A positioned element with `z-index: auto` paints as a unit but leaves its positioned descendants to the enclosing context, so `z-index` inside a module that is not a stacking context competes with other modules' elements, as it does in the browser. Stacking contexts: fixed or sticky position; `z-index` on a positioned element or a flex or grid item; opacity below 1; `mix-blend-mode`; `isolation: isolate`; `clip-path`; `mask-image`; `will-change` naming any of these properties; and everything that contains fixed descendants: `transform`, `translate`, `rotate`, `scale`, `perspective`, `filter`, `backdrop-filter`, `offset-path`, `contain` with layout or paint, and `will-change` naming one of those. `container-type` is neither, despite the layout containment the spec gives it (checked in Chromium in slice 3). Floats and inline content are not told apart from blocks. `test/probe.test.ts` checks the order against Chromium's hit testing (`elementsFromPoint`) for every overlapping pair of rows on `test/fixtures/probe`, which holds each of these properties.
- **Text** is whitespace-collapsed and cut to 80 graphemes (`Intl.Segmenter`), the last being `…`, so no emoji or accent is split.
- **For the measured checks** (slice 5) each element also carries: `words`, the box of each run of non-space characters of its own text nodes per line (`Range.getClientRects`, one reused `Range`); `fontSize`, its computed size times the scale of every `transform` and `scale` on it and its ancestors; `inlineLevel`; its `padding` box; `clip`, its clipping ancestors' box without the canvas (`null` when none clips); `clipText` (`background-clip: text`); and `allows`, the `data-allow-overflow`, `data-allow-overlap` and `data-hold` flags of it and its flat-tree ancestors. All come from the style the walk already reads.
- **Text view.** One aligned line per row. Consecutive rows without text, in one module, with the same size and opacity, whose sibling selector (`.row > i.dot`) names exactly them and no other element, collapse into one line with that selector, `×n`, their bounds and the range of `z`: particles, chart bars, grid cells. Columns pad to at most 40 characters; a longer cell widens only its own line.

## Files

```
package.json, tsconfig.json                 NEW  single package, bin "reel" (dist/cli/reel.js)
vite.config.ts                              NEW  bundles the CLI (dist/cli/reel.js, one chunk per command in dist/cli/chunks), src/runtime (dist/runtime) and src/viewer (dist/viewer)
vitest.config.ts, .oxfmtrc.json             NEW  test and format settings; Markdown and recorded tool output are not auto-formatted
.github/workflows/ci.yml                    NEW  lint, types, tests
src/assets.ts                               NEW  locates the package's templates/ and built runtime, and its version
src/cli/main.ts                             NEW  dispatch, --json output, exit codes, exit on signals; lists every command and loads only the one that runs
src/cli/command.ts                          NEW  Command type, defineCommand (typed parseArgs), UsageError; `noJson` commands and `failed` results (exit 1 without a finding)
src/cli/commands/*.ts                       NEW  one file per command in the CLI table
src/project/config.ts                       NEW  find and parse reel.json; module path resolution
src/project/tree.ts                         NEW  static module tree from <reel-scene> markup via parse5 (for lint, add, watch); module <style> texts for the server
src/project/init.ts                         NEW  scaffold and refresh; ownership tiers
src/project/blocks.ts                       NEW  marked-block upsert for AGENTS.md and .gitignore
src/project/version.ts                      NEW  version precedence, reel.json version field edit, reel_outdated / cli_outdated
src/project/files.ts                        NEW  atomic file creation and replacement (init, add)
src/project/add.ts                          NEW  module scaffold + insertion into parent <reel-sequence>
templates/project/                          NEW  example scaffold, created only in a new project: root scene.html/js, chapters/01-intro, shared/tokens.css
templates/module/                           NEW  module scaffold for `reel add`
templates/reel/types.d.ts                   NEW  .reel/types.d.ts body; init adds the header
templates/blocks/                           NEW  AGENTS.md and gitignore block bodies
templates/config/jsconfig.json              NEW  user-owned jsconfig.json
templates/guides/findings.md                NEW  finding catalog for `reel guide findings`
test/scene-types.ts                         NEW  type-level test: generated scene.js types equal the runtime's
src/runtime/index.ts                        NEW  boots the page; exposes window.__reel
src/runtime/mount.ts                        NEW  mountModule (shadow root, scene.html, scene.js, build, ctx); mounts and places <reel-scene>/<reel-sequence>; module errors as findings
src/runtime/fonts.ts                        NEW  hoists modules' @font-face rules into the document, with their conditions
src/runtime/frames.ts                       NEW  frame arithmetic shared by the CLI and the page (frame at or after t, frames of a duration)
src/runtime/scenes.ts                       NEW  <reel-scene> rules shared by the runtime and the static tree
src/runtime/registry.ts                     NEW  mount ids ↔ host elements, for in-page code and window.__reel
src/project/paths.ts                        NEW  real-path containment and regular-file lookup shared by the server, the static tree, lint and `reel add`
src/project/lock.ts                         NEW  lock file with owner token, heartbeat, stale breaking and a bounded wait, for `reel add` and video extraction
src/runtime/seek.ts                         NEW  GSAP timeline + getAnimations() wrapper; recursive child seek, sequence placement
src/runtime/resolve.ts                      NEW  rewrites relative URLs in module markup attributes and style attributes against the module directory
src/runtime/protocol.ts                     NEW  URL paths the server and the page share (page, runtime, module `<style>`s by hash) and module paths from `<reel-scene src>`; no imports
src/abort.ts                                NEW  untilAborted: race a promise with an AbortSignal without retaining results
src/temp.ts                                 NEW  makeTempDir / removeTempDir: temporary directories also removed at exit, when a signal ends the process
src/runtime/probe.ts                        NEW  in-page walk of the visible tree (shadow roots included): elements, rects, opacity, paint order; extended by layout and assertion checks
src/browser/server.ts                       NEW  local static server for project + runtime bundle
src/browser/network.ts                      NEW  proxy that refuses other hosts, service-worker block; failed external requests and WebSockets become findings
src/browser/session.ts                      NEW  Playwright launch, page.clock, seek → settle → screenshot (optionally scaled), probe, mounts' host boxes, HTML sheet screenshots; fresh views with their own context for checks
src/browser/pool.ts                         NEW  worker pool of Chromium processes; distributes frames and sample times
src/media/clips.ts                          NEW  places <video> clips and sounds on the rendered frames and seconds: mount windows, --range
src/media/video.ts                          NEW  parallel frame extraction into .reel/cache/video, cache keys, lock
src/runtime/media.ts                        NEW  <video>/<audio> discovery and hold in capture pages, <video> frames shown by time through CSS content
src/runtime/images.ts                       NEW  in-page image settling: discovery, decoding, animated and SVG-reference checks, image findings
src/render/encode.ts                        NEW  per-chunk FFmpeg segments, concat, audio mux
src/render/audio.ts                         NEW  checks each track's file; FFmpeg mix graph
src/checks/findings.ts                      NEW  Finding type, catalog table (severity, persistence), span merging
src/checks/sample.ts                        NEW  sampling grid: uniform + each module's first, middle and last frame
src/checks/check.ts                         NEW  `reel check`: lint, then one sweep over the sample grid (chunks of fresh views) that every FrameCheck consumes
src/checks/lint/index.ts                    NEW  `reel lint`: reads the module subtree, shared styles and imported scripts; runs the rules
src/checks/lint/markup.ts                   NEW  scene.html via parse5: embedded CSS, URLs, media ids, autoplay, GSAP <script>
src/checks/lint/style.ts                    NEW  CSS via css-tree: transitions, :host animations, undeclared fonts, url()/@import
src/checks/lint/script.ts                   NEW  JavaScript via oxc-parser: non-determinism, timers, media playback, imports, layout tweens, scene export
src/checks/lint/scope.ts                    NEW  scope analysis and value tracking for script rules
src/checks/lint/refs.ts                     NEW  URL classification: missing project files, network URLs
src/checks/lint/lines.ts                    NEW  line numbers from source offsets (CR LF is one break)
src/checks/png.ts                           NEW  PNG decoding and the rect of differing pixels
src/checks/determinism.ts                   NEW  two-path seek pixel comparison: arrival path, finding
src/checks/text.ts                          NEW  text blocks from the probe: glyph boxes, readable words, word counts; shared by layout, contrast and timing
src/checks/layout.ts                        NEW  overflow, clipping, overlap, occlusion, safe zones, text size; the motion rule
src/checks/contrast.ts                      NEW  text contrast from captured pixels
src/checks/timing.ts                        NEW  read time, dead stretches, empty first frame, silent film
src/checks/assertions.ts                    NEW  evaluate expect
src/snapshot/sheets.ts                      NEW  contact sheets, cut strips, phone sheet as HTML grids screenshotted in the session; tile sizes and sheet limits
src/snapshot/snapshot.ts                    NEW  `reel snapshot`: times on the frame grid, --in-parent placement, captures on the pool, output files
src/snapshot/review.ts                      NEW  which frames the --review sheets show and how each is labelled
src/snapshot/inspect.ts                     NEW  `reel inspect`: FrameDump from a probe, text table
src/diff/diff.ts                            NEW  `reel diff`: captures both trees, sorts changed cells into expected and unexpected, findings, before/after images
src/diff/git.ts                             NEW  read-only git queries; base tree export through a temporary index
src/diff/base.ts                            NEW  base tree cache under .reel/cache/rev/<tree>/: export, borrowed ignored files, cached base frames, lock
src/diff/edits.ts                           NEW  changed files → edited modules, through ProjectRefs
src/project/refs.ts                         NEW  ProjectRefs: which project files a file references (markup, CSS, JS via lint's parsers); diff and watch
src/diff/pair.ts                            NEW  pairs each working frame with a base frame through mounts shown in both
src/watch/watch.ts                          NEW  file watcher, debounce, one check run per module, shutdown
src/watch/deps.ts                           NEW  which modules a changed file touches: an index over ProjectRefs, watch's fallback
src/viewer/mounts.ts                        NEW  the mount showing at a time, the deepest showing mount, subtree membership; no DOM
src/watch/check.ts                          NEW  the Checker seam: lint as `fast`, the sweep in warm browsers as `pixels`
src/watch/viewer.ts                         NEW  the viewer's page, WebSocket and draft-render endpoint; findings kept for new viewers
src/watch/socket.ts                         NEW  minimal WebSocket server (handshake, text frames out, ping and close in)
src/runtime/live.ts                         NEW  the viewer's page (`live`): frozen clock, blocked URLs collected
src/viewer/app.ts                           NEW  viewer UI: layout, picker, findings selection, copy-reference, draft render, hot updates
src/viewer/stage.ts                         NEW  the composition's iframe, scaling, coalesced seeks, outlines
src/viewer/player.ts                        NEW  transport: real-time and frame-exact playback, stepping
src/viewer/timeline.ts                      NEW  ruler, finding marks and module blocks; scrubbing
src/viewer/findings.ts                      NEW  findings panel
src/viewer/hot.ts                           NEW  the WebSocket client; updates applied one at a time, merged
src/viewer/audio.ts                         NEW  audio playback synced to the transport
src/viewer/viewer.css, css.d.ts             NEW  the viewer's styles, light and dark, inlined into its bundle
src/audio/decode.ts                         NEW  FFmpeg decode of a file's first audio stream (PCM on a pipe, or a WAV for whisper)
src/audio/fft.ts                            NEW  radix-2 FFT
src/audio/beats.ts                          NEW  onset detection, tempo
src/audio/level.ts                          NEW  duration, peak and integrated loudness of a file
src/audio/words.ts                          NEW  whisper-cli invocation and JSON parsing
src/tools.ts                                NEW  runs an external tool for its version line; tells "not on PATH" apart (doctor, audio)
src/guide/guide.ts                          NEW  `reel guide <topic>`
templates/guides/review.md                  NEW  reviewer brief
templates/guides/{sound-effects,voiceover,icons,fonts}.md  NEW  one asset guide per kind of asset
test/fixtures/                              NEW  small projects that exercise each finding code; test/fixtures/lint/<code>/{bad,clean}, with `expect` comments on the lines the bad one must flag (not auto-formatted)
test/build.ts, test/reel.ts                 NEW  Vitest global setup that builds dist/ and makes the run's temp directory; helpers that run the built CLI and ffprobe
test/temp.ts, test/setup.ts                 NEW  each test file's own TMPDIR, removed when the file ends, failing it on a `reel-*` directory a command left; tempDir for tests
test/capture.ts                             NEW  captures every frame or a sequence of times on the pool, as render does; PNG rows decoded by FFmpeg
test/*.test.ts                              NEW  one file per area, through the CLI or a public function on a fixture
test/alternate.mjs                          NEW  preloaded into the CLI by a determinism test: serves a module in two versions on alternate reads
test/audio.ts                               NEW  click tracks with exact beat times, WAV writer, PATH with chosen tools and fake scripts
test/media.ts                               NEW  videos with a distinct colour per frame and variable timing, FFmpeg's decoded reference frames, click onsets
test/fixtures/whisper/                      NEW  whisper.cpp -ojf output recorded from real runs (speech, music, silence)
test/watch.ts                               NEW  runs `reel watch --json` on a copy of a fixture; its lines as they arrive; child processes
test/remount.test.ts                        NEW  the viewer's page without watch: nested video stops, 50 re-mounts against a fresh load, style cache
```

## Delivery

Each slice ends with its tests passing (`npm test`) and the stated command working on a fixture.

| # | Slice | Verify |
|---|---|---|
| 1 | Single-module render: `init` (scaffold only), runtime boot, seek wrapper, worker pool, chunked FFmpeg encode | `reel init /tmp/p && reel render /tmp/p -o /tmp/p.mp4`; `ffprobe` shows the expected frame count; `--workers 1` and `--workers 4` capture byte-identical PNG frames (the encoded MP4s are compared by frame count only, since chunk boundaries move keyframes) |
| 2 | Modules: `<reel-scene>`, `<reel-sequence>`, shadow roots, font hoisting, `add`, standalone module commands | two-chapter fixture renders whole and per chapter at the same pixels |
| 3 | Eyes: `snapshot` (all modes), `inspect` | `reel snapshot --review` writes three sheets; `inspect` matches fixture expectations |
| 4 | Findings core: schema, spans, lint rules, determinism check | each lint fixture yields exactly its code; a `.from()` cold-seek fixture fails determinism |
| 5 | Measured checks: layout, contrast, timing, `expect` | each fixture yields its code with a correct time span; `data-allow-*` silences it |
| 6 | Media and audio: images, video extraction and swap, mix at render, `reel audio` | a video fixture's frame at *t* matches FFmpeg's frame at *t*; rendered MP4 has audio at the right offsets; beat fixture within tolerance |
| 7 | Loop services: `diff`, `watch`, `guide`, `doctor` | in a git fixture, editing one chapter yields only `expected_change` in it; watch re-reports its fast batch in under 1 s |
| 8 | Live viewer | editing one module updates the open viewer in under 200 ms at the same time; findings panel seeks on click; draft render plays in the viewer |
| 9 | Lifecycle: full `AGENTS.md` content, refresh with ownership tiers | running `reel init` twice is a no-op; user edits outside marked blocks survive |

## Context for the implementer

The agent writes ordinary HTML, CSS and a JavaScript timeline; there is no scenario language. It uses the CLI as its eyes and test suite. Illustrative project:

```
my-video/
  reel.json                 viewport, fps, shared styles
  scene.html, scene.js      root module: a <reel-sequence> of chapters, plus music
  shared/tokens.css         colours, type scale
  shared/fonts/
  chapters/
    01-hook/
      scene.html            markup + styles for this chapter
      scene.js              { duration, build({ root, tl, q }) }
    02-problem/ ...
```

Loop for one module:

1. Write `scene.html` and `scene.js`.
2. `reel watch chapters/01-hook`: lint and check findings within a second of each save; the user follows along in the live viewer.
3. `reel inspect --at 2.4`: exact text view of a frame.
4. `reel snapshot --review`: contact sheets; look and fix what reads badly.
5. `reel diff`: confirm only the intended frames changed since the last commit.
6. `reel guide review`: hand the brief and the sheets to a fresh subagent; fix its P0s and worthwhile P1s.
7. `reel render` on the root once everything passes.

For a five-chapter video, an orchestrator writes the root and shared tokens, starts one agent per `chapters/NN-*` directory running this loop, then checks and reviews the seams between chapters on the root.

## Follow-ups

- **Storyboard as tests:** a `storyboard.yaml` of shots with times and expectations, compiled into motion assertions. Worth doing once agents regularly plan films before building them.
- **Reference matching:** perceptual comparison of rendered frames against reference stills or video. Worth doing for "make it look like this" work.

## Open questions

None.
