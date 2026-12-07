Read this when a finding's message and fix do not tell you what to change: every code with its rule, threshold and usual fix.

# Findings

Every reel command reports problems as findings of one shape. In text, one line each, then its fix:

```
warning text_too_small (src/scenes/stats.tsx:21, f30–f89, stats +0–+59, 120×28 px at 400,610): font size 20 px on screen, minimum 28.1 px (0.026 × the frame's short side) for "Teams"
  fix: raise the font size to at least 29 px as it shows on screen, after any scale or perspective on the text or its ancestors
```

That is: severity, code, then the JSX line that rendered the element, the frames it spans in the video, the innermost named clip with the same frames counted from its first (`+0` is its first frame, as `useFrame()` counts in it), and the area in video pixels, each when it applies. With `--json`, these are `file`, `line`, `frames`, `clip`, `clipFrames` and `rect`. To look at a finding up close, pass its first frame and its `rect` to `reel frames`: the line above gives `npx reel frames --at 30 --crop 400,610,120,28`, that area alone, enlarged. `reel check` also writes the findings to `.reel/findings.json` (`.reel/findings-<name>.json` for `src/videos/<name>.tsx`; see [videos.md](videos.md)). With `--scene <name>`, frame numbers count from that clip's first frame.

- `error`: fix it; the command exits 1 while one is left.
- `warning`: probably wrong. Fix it, or keep it on purpose and tell the user why.
- `info`: a note; nothing to change.

`reel check` samples 4 frames per second plus the first, middle and last frame of the video and of every clip. A sampled finding is reported only when it lasts at least its minimum span (below), so a brief state during an entrance is not reported. Elements rendered from one line of a `map` share the line and differ in `rect`.

*S* is the frame's short side in pixels: 1080 at 1920×1080, also at 1080×1920.

## Source and setup

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `type_error` | error | TypeScript reports a diagnostic | Fix the code at the line; a wrong prop name or import shows here |
| `nondeterministic_api` | error | `Date.now()`, `new Date()` without arguments, any `Date(…)` call without `new`, `performance.now()`, `Math.random()` | Use frames and `random(seed)` |
| `timer_or_raf` | error | `setTimeout`, `setInterval`, `requestAnimationFrame` | Compute the value from `useFrame()` |
| `css_transition` | error | a CSS transition with a duration or delay, in a stylesheet, a `style` prop or an `el.style` write | Compute the value from the frame, or use `@keyframes` |
| `media_playback_call` | error | `autoPlay` on `<video>` or `<audio>`, or `.play()`, `.pause()`, a `currentTime` write on one | Remove it; reel plays media by frame |
| `external_url` | error | an `http(s):` or `//` URL in an import, `src`, `poster`, a loading `href`, `url()`, `@import` or `image-set()` | Download the file into the project and refer to it there |
| `missing_file` | error | a referenced file does not exist (also when the page or the render cannot find an image, video or sound) | Fix the path: imports and stylesheet `url()`s are relative to their file; `src` and inline-style URLs are from the project root, where `/name` is `public/name` |
| `font_not_declared` | warning | a `font-family` that is neither generic nor declared by an `@font-face` or a `FontFace` a script adds to `document.fonts` | Add the font file and an `@font-face` ([fonts.md](fonts.md)), or use a generic family |

## Loading and playing the page

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `runtime_error` | error | an exception or rejected promise in the page | Fix the component that threw; the message has the error |
| `timeline_invalid` | error | a `Reel`, `Clip` or `Sequence` placement reel cannot use, or a `<video>`/`<audio>` with `<source>` children instead of `src`, a `#t=` that is not a time range, a `data-volume` that is neither a gain from 0 to 1000 nor `frame:gain` points with rising frames, a `data-loudness` that is not a number above −70 and at most 0, `loop` on a `<video>`, or a `data-speed` that is not a number from 0.001 to 1000 or `fit` (`fit` needs a `#t=` end) ([timeline.md](timeline.md)); or a `cue()` of a word its line does not say ([voiceover.md](voiceover.md#6-time-scenes-by-their-lines)) | As the message says; the video does not mount until it is fixed |
| `timeline_cut` | warning | a clip, or a `<Reel>` with explicit `frames`, ends before a clip or sequence inside it does | Lengthen the outer clip, or drop its `frames` to derive it |
| `media_added_late` | error | a `<video>` or `<audio>` that was not rendered when the video loaded, whose `src`, `muted`, `data-volume`, `data-loudness`, `data-speed`, `loop` or a `<video>`'s `data-hold` changed, or that left the tree | Render it on every frame and place it with a `Clip` ([media.md](media.md)) |
| `media_ends_early` | warning | a `<video>`'s picture runs out by the start of its clip's last frame, without `data-hold` | Add `data-hold` to hold its last picture, `data-speed="fit"` to stretch `#t=a,b`, or shorten the clip ([media.md](media.md)) |
| `transition_same_footage` | warning | a clip enters with `fade`, `slide` or `wipe` while it and the clip before it show the same video file: two moments of one recording at once | Cut: remove `enter` from the entering clip ([media.md](media.md)) |
| `media_unreadable` | error | an image, video or sound file does not decode, or a sound has no samples; a `<video>` or `<audio>` whose `src` is a `data:` or `blob:` URL; a `<video>` without `muted` has no sound | Replace the file, or add `muted` to silent footage |
| `animated_image` | error | an animated SVG, or an animated GIF, APNG, WebP or AVIF used in CSS or an SVG `<image>` | Show the GIF, APNG, WebP or AVIF with `<img>`; animate the SVG's markup in JSX ([media.md](media.md)) |
| `image_external_resource` | error | an SVG shown as an image refers to another file, which browsers never load | Inline the SVG as JSX |
| `network_request_blocked` | error | the page asked for something on another host | Download the file into the project |

## Frames

Measured on the sampled frames by `reel check`.

| Code | Severity | Reported when | Minimum span | Fix |
|---|---|---|---|---|
| `nondeterministic_frame` | error | one frame gives different pixels when reached by two different seek paths | – | Compute everything from the frame: no timers, clocks, `Math.random`, or state kept between renders ([animation.md](animation.md)). When the message says no element's box, opacity or text differs: inside an image, give it one `src` on every load; elsewhere, round a fractional scale or translate so edges land on whole pixels |
| `text_overflow` | error | a text block's ink reaches outside its own padding box (more than 5% of the size sideways, 0.3 em above or below) | 0.2 s | Add `data-fit` to shrink the text until it fits ([fonts.md](fonts.md)); or widen the box or shorten the text |
| `text_overlap` | error | ink of two text blocks, or of two lines of one block, overlaps by 15% of the smaller height | 0.5 s | Move one block, or raise `line-height` |
| `text_occluded` | error | an element painted later hides a quarter or more of a word | 0.5 s | Move the cover or the text, or change their order |
| `clipped_by_ancestor` | warning | an ancestor's `overflow` or `clip-path` cuts off more than a tenth of text | 0.5 s | Enlarge the ancestor, or move the text inside it |
| `out_of_canvas` | warning | text, or an image that does not deliberately bleed off an edge, partly outside the frame | 0.5 s | Move it inside the frame |
| `outside_safe_zone` | warning | text outside the centred 80% of the frame; an image reaching into the outer 5% of a side without bleeding off it | 0.5 s | Move it towards the centre or make it smaller |
| `text_too_small` | warning | font size on screen, after transforms, below 0.026 *S* (28 px at 1080) | – | Raise the font size |
| `low_contrast` | warning | contrast between the glyphs and what is behind them below 4.5:1, or 3:1 for text of at least 0.04 *S* (43 px at 1080); text below the `text_too_small` size is not measured, so a contrast problem can appear once it is enlarged | 0.5 s | Darken or lighten the text or its background, or put a panel behind it |
| `line_too_brief` | warning | a text block (all its lines and words together) is readable for less than 0.75 × (0.5 s + 0.3 s per word), even at the longest the samples allow | – | Show it longer, or cut words |
| `dead_stretch` | warning | nothing on screen changes for more than 3 s | – | Add motion (a slow drift or push-in, an element entering) or shorten the stretch |
| `mostly_still` | warning | the picture rests for more than 40% of the video and more than 3 s in all, judged between neighbouring frames checked; `data-hold` does not excuse it (judged only on the whole video: not with `--scene`, `--at` or a partial `--range`) | – | Enter elements in turn, give each scene a slow drift, join scenes with transitions; if the user asked for a still look, keep it and tell them |
| `first_frame_empty` | warning | frame 0 is one colour (not judged with `--scene`) | – | Show something on frame 0 |
| `silent_film` | info | the video is over 15 s long with no `<audio>` and no unmuted `<video>` (not judged with `--scene`) | – | – |

Text below half opacity is not judged. A layout or contrast problem whose text moves on every sampled frame is reported only when the motion lasts 1.5 s; once the text rests, the usual minimum span applies. While an `enter` transition shows, text of the two clips is not compared for `text_overlap` or `text_occluded`, and neither side is judged for `low_contrast`.

## Sound

`reel check` (not with `--at`) and `npx reel audio` without a file measure the mix as the render hears it, in 100 ms blocks. A track is a voice when it sounds like speech: its pitch glides and it pauses between words; nothing marks it.

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `voice_buried` | warning | a voice leads the other sound playing with it by under 6 dB of loudness, over at least 0.5 s of its speech | Set the other tracks' `data-volume` to the values the fix names, which bring the voice's median lead over them to 10 dB, or raise the voice |
| `mix_overload` | warning | the tracks playing together peak over 3 dB above what the limiter lets through, so it flattens them | Lower the named tracks' `data-volume` to the values the fix names |

## Other commands

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `word_timestamps_unavailable` | info | `reel audio` cannot give word times: no `whisper-cli` on `PATH` or in `~/.cache/whisper.cpp`, or no model | Install both as "Word timings" in [voiceover.md](voiceover.md#word-timings) shows |
| `diff_needs_git` | error | `reel diff` outside a git repository | Run it in a repository, or skip it |
| `unexpected_change` | warning | `reel diff`: pixels changed outside the clips your edit touched | Check that the change was meant |
| `expected_change` | info | `reel diff`: pixels changed where your edit was | – |

`npx reel diff` compares the video's frames with the last commit (`--base <rev>` for another revision) and writes the changed frames to `.reel/diff/`. Run it after an edit that should leave the other scenes as they were.

## Keeping a warning on purpose

When a warning describes what you mean, mark the element and tell the user why:

- `data-allow-overflow` silences `text_overflow`, `clipped_by_ancestor`, `out_of_canvas` and `outside_safe_zone`.
- `data-allow-overlap` silences `text_overlap` and `text_occluded`.
- `data-hold` silences `dead_stretch` while what it marks shows. It is for a hold the user asked for, such as a title card held for them to read aloud; for any other still stretch, add motion instead. It does not silence `mostly_still`, which has no opt-out: keep that warning and tell the user.

Each applies to the element and everything inside it, and works on a `Clip` too (`<Clip data-hold frames={150}>`).
