Read this when timing sound, cutting to beats or balancing a mix.

# Sound

`audio <file> --fps <n>` analyses a file without loading the video. Use the project's FPS. `--json` includes `frames`, `peak.frame` when audible and `beatFrames` when timed. Use `--details` for the full text report.

- Keep media mounted with fixed playback properties and a local `src`. Sound starts with its clip and stops at the clip boundary. Outside clips it starts at video frame 0.
- To align a hit, subtract its peak frame from the event frame. Trim excess lead-in if that gives a negative start. Account for transition overlaps when placing cuts on beats.
- `#t=a,b` trims in seconds. `loop` on `<audio>` repeats that region. Use `data-volume="0"` to silence audio. Only video respects `muted`.
- `data-loudness` sets integrated LUFS before `data-volume` applies linear gain. For fades and ducking, supply space-separated `frame:gain` points in increasing clip-local frames. Gain interpolates between points and holds outside them. Visual fades leave sound unchanged.

Run `audio` without a file to measure the mix. Check speech levels against competing tracks, limiter cuts and silences. Preview caps gain at 1. Render uses the specified gain.
