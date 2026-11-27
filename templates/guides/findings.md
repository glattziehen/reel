# Finding codes

Every code `reel` reports, by the check that reports it. *S* is the frame's short side in pixels (1080 at 1920×1080). A sampled finding is reported only when it lasts at least its minimum span; `check` samples 4 times per second plus each module's start, midpoint and last frame.

## Source (`reel lint`, and the start of `reel check`)

| Code | Severity | Reported when |
|---|---|---|
| `nondeterministic_api` | error | `Date.now()`, `new Date()`, `performance.now()` or `Math.random()`; use `ctx.random` |
| `bare_import` | error | an import specifier that is not a relative path |
| `timer_or_raf` | error | `setTimeout`, `setInterval` or `requestAnimationFrame` |
| `css_transition` | error | any CSS `transition` |
| `media_playback_call` | error | `autoplay`, `.play()`, `.pause()` or a write to `currentTime` |
| `gsap_loaded_by_module` | error | a module loads GSAP itself; use `ctx.gsap` |
| `external_url` | error | `http(s):` in `src`, `href`, `url()`, `@import` or `import` |
| `missing_file` | error | a referenced project file does not exist (also reported at run time for an image, video or audio file the page or the mix cannot find) |
| `scene_export_invalid` | error | `scene.js`'s default export is not `{ duration, build }`, `duration` ≤ 0, or no `duration` and no `<reel-scene>` to take it from |
| `module_cycle` | error | a module mounts itself through its children |
| `module_markup_invalid` | error | a `<reel-scene>` without a `src` inside the project, inside another `<reel-scene>`, `<svg>`, `<math>` or `<select>`, with a `start` or `overlap` that is not seconds ≥ 0, or with `overlap` on the first scene or longer than the previous one; a `<video>` or `<audio>` whose `data-start`, `data-offset` or `data-volume` is not a number ≥ 0, or that has `<source>` children but no `src` |
| `inline_event_handler` | error | an `on*` event attribute (`onclick`, `onload`, …) in module markup; it runs outside `build` and `seek` |
| `host_animation` | warning | a module's own `:host` rule sets `animation`; it would run on the parent's clock |
| `font_not_declared` | warning | a `font-family` with no `@font-face` that is not a generic family |
| `layout_property_tween` | warning | a tween of `top`, `left`, `width`, `height` or `margin` |

## Page (any command that loads the page)

| Code | Severity | Reported when |
|---|---|---|
| `runtime_error` | error | an exception in `build` or `seek`, or anything else that stops a module mounting |
| `network_request_blocked` | error | the page requested a URL outside the project |
| `media_unreadable` | error | an image, video or audio file exists but does not decode, an audio stream has no samples, a video ends before a frame it must show, or a `<video data-audio>` has no sound |
| `animated_image` | error | an image has more than one frame (GIF, APNG, animated WebP or AVIF, animated SVG); it would play on the browser's clock. Use a `<video>` or a still |
| `image_external_resource` | error | an SVG shown as an image references another file, which browsers never load for it; inline the file as a `data:` URL, or put the SVG markup in `scene.html` |

## Frames (`reel check`)

| Code | Severity | Reported when | Minimum span |
|---|---|---|---|
| `nondeterministic_frame` | error | frame *t* differs when reached by another seek path | – |
| `text_overflow` | error | a text element's content is larger than its box | 0.2 s |
| `text_overlap` | error | the boxes of two different text elements intersect | 0.5 s |
| `text_occluded` | error | another element paints over part of a text box | 0.5 s |
| `clipped_by_ancestor` | warning | content cut off by an `overflow: hidden` ancestor | 0.5 s |
| `out_of_canvas` | warning | visible content partly outside the frame | 0.5 s |
| `outside_safe_zone` | warning | text outside the centred 80% of the frame, other content outside 90% | 0.5 s |
| `text_too_small` | warning | font size below 0.026 *S* (28 px at 1080p) | – |
| `low_contrast` | warning | text contrast below 4.5:1, or 3:1 for text at least 0.04 *S*, against the background measured with the text hidden | 0.5 s |
| `line_too_brief` | warning | text visible for less than 0.75 × (0.5 s + 0.3 s per word) | – |
| `dead_stretch` | warning | no pixel changes for more than 3 s | – |
| `first_frame_empty` | warning | frame 0 is a single colour | – |
| `silent_film` | info | longer than 15 s with no audio | – |
| `expect_failed` | error | an `expect` assertion fails | – |
| `expect_selector_invalid` | error | an `expect` selector matches no element or several | – |

Text in two different modules is not checked for `text_overlap` or `text_occluded` during their declared `overlap`: a transition is meant to show both.

## Other commands

| Code | Severity | Command | Reported when |
|---|---|---|---|
| `unexpected_change` | warning | `diff` | pixels changed outside the modules you edited, or outside their time windows |
| `expected_change` | info | `diff` | pixels changed inside an edited module; `rect` shows where |
| `diff_needs_git` | error | `diff` | the project is not in a git repository |
| `reel_outdated` | info | `lint`, `check` | `reel` is newer than the version in `reel.json`; run `reel init` |
| `cli_outdated` | warning | `lint`, `check` | `reel.json` names a newer `reel` than the one running; upgrade `reel` |
| `word_timestamps_unavailable` | info | `audio` | `whisper-cli` is not on `PATH`, or no model is set (`--model`, `REEL_WHISPER_MODEL`) |

## Opting out

Put the attribute on the element when breaking the rule is the point:

- `data-allow-overflow`: silences `text_overflow`, `clipped_by_ancestor`, `out_of_canvas`, `outside_safe_zone`.
- `data-allow-overlap`: silences `text_overlap`, `text_occluded`.
- `data-hold`: silences `dead_stretch` inside the element or module.
