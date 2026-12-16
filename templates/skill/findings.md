Read this when interpreting checks, fitting text or allowing deliberate exceptions.

# Findings

`check` samples twice per second plus the first, middle and last frames of the video and each clip. Use `--at` for specific states. Text output shows three findings per code per clip. `--json` includes all. Run the printed crop command to inspect a region.

## Text

`data-fit` shrinks HTML text within a fixed box after fonts load. Set the largest allowed font size. The minimum is 1.8% of the frame's short side. A box that grows with its contents gives no constraint. Changing text can resize on every frame.

Text below half opacity escapes layout checks. Moving text needs 1.5 seconds of continuous motion before a persistent layout issue counts. During transitions, reel skips overlaps between the two clips.

## Exceptions

For a deliberate exception, set `data-allow` to space-separated codes on the narrowest applicable element. It covers descendants, including errors. Overlaps with outside elements still count. Only these measured findings support it.

| Code | Trigger |
|---|---|
| `text_overflow` | Ink spills horizontally or by over 0.3 em vertically for 0.2 s |
| `text_overlap` | Ink overlaps by a third of the smaller height for 0.5 s |
| `out_of_canvas` | Text crosses the frame edge for 0.5 s after clipping |
| `text_too_small` | Transformed font size falls below the minimum |
| `line_too_brief` | Three or more words show for less than 75% of 0.5 s plus 0.3 s per word, excluding code |
| `nondeterministic_frame` | Different seek paths produce different pixels |

## Other findings

| Code | What to check |
|---|---|
| `type_error` | TypeScript diagnostic |
| `runtime_error` | Page exception or rejected promise |
| `nondeterministic_api` | Clock or unseeded randomness |
| `timer_or_raf` | Animation loop outside reel |
| `css_transition` | CSS duration or delay |
| `media_playback_call` | Manual playback or seeking |
| `external_url` | Remote asset in source |
| `network_request_blocked` | Remote request at runtime |
| `missing_file` | Asset path relative to the importing file or public root |
| `font_not_declared` | Missing local font declaration |
| `timeline_invalid` | Clip structure, media properties or missing cue |
| `timeline_cut` | Parent ends before child |
| `media_added_late` | Media added, removed or changed after mount |
| `media_ends_early` | Picture runs out before the clip ends |
| `transition_same_footage` | Overlapping trims of one file |
| `media_unreadable` | Decode failure, inline media or unmuted silent footage |
| `animated_image` | Animation outside a seekable image element |
| `image_external_resource` | SVG image references another file |
| `dead_stretch` | Over 5 s unchanged, excluding held media |
| `silent_film` | Over 15 s without an audio source |
| `voice_buried` | Voice leads other tracks by under 6 dB for at least 0.5 s |
| `mix_overload` | Peak exceeds limiter threshold by over 3 dB |
| `word_timestamps_unavailable` | Missing transcriber or model |
| `diff_needs_git` | No Git repository |
| `unexpected_change` | Pixels changed outside edited clips |
| `expected_change` | Pixels changed within edited clips |
