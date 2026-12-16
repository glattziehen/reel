Read this when working with multiple videos in one project.

# Multiple videos

Each `src/videos/<name>.tsx` default-exports one video. Keep shared components outside this directory. The name `video` is reserved for `src/video.tsx`.

- Use `--video <name>` to scope commands, including preview comments. File analysis with `audio --fps` bypasses video selection.
- Without a name, `check` and `render` process every video. Check all affected videos after changing a shared component. Preview lets the viewer switch videos.
- `src/video.tsx` keeps `render.mp4`. Named entries produce `render-<name>.mp4`.
