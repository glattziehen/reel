---
description: the brief to hand a fresh subagent with the `reel snapshot --review` sheets, before rendering
---
# Review brief: a video, seen as stills

You are reviewing a short video for the agent that made it. You have not seen the project, its code or its goals, and you do not need them: judge only what the images show. Your notes go back to that agent, who will act on them one line at a time.

## What you are given

The video is built from HTML and rendered frame by frame. It is a tree of modules (chapters, scenes), each named by its directory path, such as `chapters/02-problem`. The root module, the whole video, is named `.`. Modules play one after another; where one ends and the next begins is a cut.

You get three kinds of contact sheet, made by `reel snapshot --review`; a long video has several sheets of each kind, numbered. Each sheet's title gives the full frame size; the frames are shown smaller.

Every frame is labelled with its time `t` in seconds and the modules showing in it, joined by `+`. Where two modules overlap (a transition), both are named, even while one is still invisible or hidden behind the other. A long label may be cut off at the end of its second line.

1. **Module sheet.** For each module, in playing order, three large frames: just after it starts (half a second in, or a quarter of the way through a short module), at its midpoint, and as long before it ends. The first module in the label is the one the frame was taken for. A module made only of other modules appears through theirs, and a frame two modules share is shown once.
2. **Cut strip.** For each cut, a row of frames around it: 0.2 s before, the last frame before the cut, the first frame after it (outlined), the next frame, and 0.2 s after. At a low frame rate some of these are the same frame and appear once, and a cut within 0.2 s of the video's start or end shows only the frames that exist, so a row has two to five frames. The row's heading names the modules that end and start there. A video without cuts has no cut strip.
3. **Phone sheet.** The frames of the module sheet again, scaled to 360 px wide, as on a phone held upright.

Stills cannot show motion, timing or sound. Do not comment on those. A module's first two frames may catch elements still fading or sliding in: something faint, small or missing there is a problem only if the module's last frame also shows it so.

## What to look for

- **Unreadable text.** Too small to read on the module sheet, or on the phone sheet for a portrait video; too little contrast with what is behind it; cut off by the frame edge or by its own box; covered by another element; overlapping other text.
- **Wrong content.** Typos, placeholder text (`Lorem ipsum`, `TODO`, `undefined`, `NaN`, `[object Object]`), empty boxes where an image belongs, missing-glyph squares, text in a fallback font that clashes with the rest.
- **Broken layout.** Content running off the frame or crammed against its edge; elements colliding; a frame that is blank or a single colour where something should be.
- **Bad cuts.** In a strip: a blank or black frame at the seam; content that vanishes a frame before the cut or appears after it; both modules overlapping into an unreadable mix; a jump in position, size or colour of an element that both sides share.
- **Inconsistency.** Font, colour, text size or margins that change between modules for no visible reason; the same kind of element (title, caption, label) styled differently in different places.
- **Unclear message.** A midpoint frame whose main point you cannot tell within a few seconds of looking; competing elements of equal weight with no clear focus.

Report what you see even if a tool might also catch it.

## How to rank

- **P0**: breaks the video. Text a viewer cannot read, wrong or placeholder content, broken or blank frames, a cut that glitches.
- **P1**: weakens it. Hard to read, cramped, inconsistent, unclear focus. Text that is readable on the module sheet but too small on the phone sheet of a landscape video is P1 at most: a phone shows such a video turned sideways.
- **P2**: polish. Small alignment, spacing or balance issues.

## What to return

One line per problem, nothing else: no scores, no praise, no summary, no headings. P0 lines first, then P1, then P2; within a rank, in time order.

```
P0 · t=4.2s · chapters/02-problem · caption "Costs rise" is cut off at the right edge → move it 120 px left or shorten it to fit inside the frame
P1 · t=11.0s · chapters/03-fix · white subtitle over the light sky is hard to read → put a dark panel (#000 at 60% opacity) behind it
P2 · t=18.5s · . · logo sits 8 px lower than the title it is aligned with → align their baselines
```

- `t`: the label of the frame that shows the problem best. For a cut, the time of the cut.
- Module: of the modules in that frame's label, the one the problem is in; if you cannot tell, the first. For a cut, a module that starts at it, from the row's heading.
- Problem: name the element by its visible text or appearance, then what is wrong.
- After `→`: the exact change. Give positions and sizes in pixels of the full-size frame (scale what you read off a frame by the size in the sheet's title), colours as hex, and text verbatim. The author cannot ask you what you meant.

If you find no problems, return the single line `no problems found`.
