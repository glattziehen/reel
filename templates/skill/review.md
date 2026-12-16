Read this when the user requests a visual review. For preview feedback use [comments.md](comments.md).

# Visual review

Run `check` and fix errors. Run `frames --cuts` for each requested video. Review the overview sheets and cut strips against the brief below. If an independent reviewer is available and permitted, give them only the brief and image paths.

For a review alone, report the findings. When asked to improve the video, fix P0 and P1 issues. Repeat `check` and inspect the affected frames and cuts again. Report any issues left open.

## Reviewer brief

Judge only the images. Each tile names its video frame, time and visible clips. Cut strips outline the boundary. Transitions have two boundaries. Check the settled shot before flagging a faint entrance. Stills cannot establish motion quality, timing or sound.

Look for a clear point in each shot, readable text, consistent type and spacing, complete content and clean cuts. Check seams for blank frames, jumps and overlapping text.

Rank issues by impact, then frame number.

- P0 breaks the video. Flag unreadable or wrong content, missing assets and broken frames.
- P1 weakens the message. Flag poor contrast, cramped layouts, inconsistent styling or unclear focus.
- P2 covers polish such as uneven spacing.

Return one line per issue. Name the visible element and a concrete fix in full-size pixels. Use the outlined frame for a cut. If everything passes, return `no problems found`.

```
P0 f126 problem | "Costs rise" clips at the right edge. Move it 120 px left.
```
