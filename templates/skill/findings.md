Read this when a finding's message and fix do not tell you what to change: every code with its rule, threshold and usual fix.

# Findings

Text output shows three findings per code per clip. Use `--json` for all. `data-allow` accepts space-separated codes and applies to the element and its descendants. Overlaps with outside elements still count.

Run the crop command under a visual finding to see the affected region. Frame numbers are relative to `--scene` when supplied. A clip's `+0` means its first frame. Use `--json` for exact fields.

`reel check` samples 2 frames per second plus the first, middle and last frame of the video and of every clip. A sampled finding is reported only when it lasts at least its minimum span (below), so a brief state during an entrance is not reported. Elements rendered from one line of a `map` share the line and differ in `rect`.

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
| `font_not_declared` | note | a `font-family` that is neither generic nor declared by an `@font-face` or a `FontFace` a script adds to `document.fonts` | Install and import its Fontsource package, or add the font file with an `@font-face` ([fonts.md](fonts.md)); or use a generic family |

## Loading and playing the page

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `runtime_error` | error | an exception or rejected promise in the page | Fix the component that threw; the message has the error |
| `timeline_invalid` | error | a `Reel`, `Clip` or `Montage` placement reel cannot use, or a `<video>`/`<audio>` with `<source>` children instead of `src`, a `#t=` that is not a time range, a `data-volume` that is neither a gain from 0 to 1000 nor `frame:gain` points with rising frames, a `data-loudness` that is not a number above −70 and at most 0, `loop` on a `<video>`, or a `data-speed` that is not a number from 0.001 to 1000 or `fit` (`fit` needs a `#t=` end) ([timeline.md](timeline.md)); or a `cue()` of a word its line does not say ([voiceover.md](voiceover.md#scene-timing)) | As the message says; the video does not mount until it is fixed |
| `timeline_cut` | note | a clip, or a `<Reel>` with explicit `frames`, ends before a clip or montage inside it does | Lengthen the outer clip, or drop its `frames` to derive it |
| `media_added_late` | error | a `<video>` or `<audio>` that was not rendered when the video loaded, whose `src`, `muted`, `data-volume`, `data-loudness`, `data-speed`, `loop` or a `<video>`'s `data-hold` changed, or that left the tree | Render it on every frame and place it with a `Clip` ([media.md](media.md)) |
| `media_ends_early` | note | a `<video>`'s picture runs out by the start of its clip's last frame, without `data-hold` | Add `data-hold` to hold its last picture, `data-speed="fit"` to stretch `#t=a,b`, or shorten the clip ([media.md](media.md)) |
| `transition_same_footage` | note | a clip enters with `fade`, `slide` or `wipe` while it and the clip before it show the same video file: two moments of one recording at once | Cut: remove `enter` from the entering clip ([media.md](media.md)) |
| `media_unreadable` | error | an image, video or sound file does not decode, or a sound has no samples; a `<video>` or `<audio>` whose `src` is a `data:` or `blob:` URL; a `<video>` without `muted` has no sound | Replace the file, or add `muted` to silent footage |
| `animated_image` | error | an animated SVG, or an animated GIF, APNG, WebP or AVIF used in CSS or an SVG `<image>` | Show the GIF, APNG, WebP or AVIF with `<img>`; animate the SVG's markup in JSX ([media.md](media.md)) |
| `image_external_resource` | error | an SVG shown as an image refers to another file, which browsers never load | Inline the SVG as JSX |
| `network_request_blocked` | error | the page asked for something on another host | Download the file into the project |

## Frames

Measured on the sampled frames by `reel check`.

| Code | Severity | Reported when | Minimum span | Fix |
|---|---|---|---|---|
| `nondeterministic_frame` | error | one frame gives different pixels when reached by two different seek paths | – | Compute everything from the frame: no timers, clocks, `Math.random`, or state kept between renders ([animation.md](animation.md)). When the message says no element's box, opacity or text differs: inside an image, give it one `src` on every load; elsewhere, round a fractional scale or translate so edges land on whole pixels |
| `text_overflow` | note | a text block's letters run past its own padding box sideways, or its ink more than 0.3 em above or below; text that an `overflow` or an `inset()` clip path cuts is not judged | 0.2 s | Add `data-fit` to shrink the text until it fits ([fit.md](fit.md)); or widen the box or shorten the text |
| `text_overlap` | note | ink of two text blocks, or of two lines of one block, overlaps by a third of the smaller height | 0.5 s | Move one block, or raise `line-height` |
| `out_of_canvas` | note | text partly outside the frame, after any `overflow` or `clip-path` that cuts it; images may bleed | 0.5 s | Move it inside the frame |
| `text_too_small` | note | font size on screen, after transforms, below 0.018 *S* (19.4 px at 1080) | – | Raise the font size |
| `line_too_brief` | note | a text block of three or more words (all its lines together) is readable for less than 0.75 × (0.5 s + 0.3 s per word), even at the longest the samples allow; a block holding `<pre>` or `<code>` is not judged | – | Show it longer, or cut words |
| `dead_stretch` | note | nothing on screen changes for more than 5 s, except while a `<video>` or animated `<img>` holds its last picture with `data-hold` | – | Shorten the stretch or bring in the next element sooner |
| `silent_film` | note | the video is over 15 s long with no `<audio>` and no unmuted `<video>` (not judged with `--scene`) | – | – |

Text below half opacity is not judged. A layout problem whose text moves on every sampled frame is reported only when the motion lasts 1.5 s; once the text rests, the usual minimum span applies. While an `enter` transition shows, text of the two clips is not compared for `text_overlap`.

## Sound

`reel check` (not with `--at`) and `npm run -s reel -- audio` without a file measure the mix as the render hears it, in 100 ms blocks. A track is a voice when it sounds like speech: its pitch glides and it pauses between words; nothing marks it.

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `voice_buried` | note | a voice leads the other sound playing with it by under 6 dB of loudness, over at least 0.5 s of its speech | Set the other tracks' `data-volume` to the values the fix names, which bring the voice's median lead over them to 10 dB, or raise the voice |
| `mix_overload` | note | the tracks playing together peak over 3 dB above what the limiter lets through, so it flattens them | Lower the named tracks' `data-volume` to the values the fix names |

## Other commands

| Code | Severity | Reported when | Fix |
|---|---|---|---|
| `word_timestamps_unavailable` | note | `reel audio` cannot give word times: no `whisper-cli` on `PATH` or in `~/.cache/whisper.cpp`, or no model | Install both as "Word timings" in [voiceover.md](voiceover.md#word-timings) shows |
| `diff_needs_git` | error | `reel diff` outside a git repository | Run it in a repository, or skip it |
| `unexpected_change` | note | `reel diff`: pixels changed outside the clips your edit touched | Check that the change was meant |
| `expected_change` | note | `reel diff`: pixels changed where your edit was | – |

`npm run -s reel -- diff` compares the video's frames with the last commit (`--base <rev>` for another revision) and writes the changed frames to `.reel/diff/`. Run it after an edit that should leave the other scenes as they were.
