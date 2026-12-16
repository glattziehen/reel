Read this when using footage, zoom or animated images.

# Footage

`frames <file>` samples the source and reports changes in seconds and source pixels. Use those coordinates for trims and zooms. Project commands use timeline frames.

- Set `src` directly on `<video>`. Keep the element and playback properties fixed across frames. reel controls playback from the enclosing clip. Use `muted` for silent footage. Video cannot loop.
- `#t=a,b` selects seconds in the file. `data-speed` changes playback rate while preserving pitch. `data-speed="fit"` stretches a bounded trim to the clip.
- When the picture runs out, its box stays empty. `data-hold` freezes the last picture without extending sound. A transition between cuts of one recording shows both moments at once.
- Set `objectViewBox` to `zoom([x,y,w,h], p)` on video or images. Match the region's aspect ratio to the element. To track a target, interpolate an overlaid SVG's viewBox from the full source bounds to the same region with the same progress.

## Animated images

Use `<img>` for animated raster files. They loop from the clip's start unless `data-hold` freezes the last frame. CSS backgrounds and SVG image references cannot seek animations. Inline SVG as JSX for frame-driven changes or external resources.
