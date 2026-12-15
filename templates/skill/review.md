Read this when the user asks for a review of the video (how to get one, and the brief for the reviewer), or has review comments from `reel preview`.

# The user's comments

The user's open comments from `reel preview` are in `.reel/comments.md` (each video's in `.reel/comments-<name>.md` in a project of several); read it again each round, as the user may add more. It opens with a line stating its units, then has one section per comment: `## 3 · f45 · label f5` (comment 3, video frame 45, frame 5 of the named clip `label`), a line per target, an optional `> quote` of text the user selected, and the note. A target reads `` `src/scenes/problem.tsx:9` h2 "Rents doubled…" at 200,40 344×32 ``: the JSX line that drew the element, its tag, the start of its text, and its box in video pixels at that frame. In a project of several videos the opening line names the video; pass its `--video <name>` to every command for those comments, `reel comments` included.

- Edit the element at the target's line. When one line draws several elements (a list), the text and box tell which. A `› svg > path` after the line names an element inside what that line drew; `the whole frame` is a note about the frame as a whole.
- Read a comment with several targets as one note about them together, such as aligning them.
- Fix every comment. Then run `npm run -s reel -- check`, then `npm run -s reel -- frames --at` with the commented frames (`--at 45,150`), and look at each.
- Mark each fixed comment done: `npm run -s reel -- comments --done 3,4`. It leaves the file, and the user's viewer shows it done. Leave a comment open when you did not fix it, and tell the user which you left and why.


# Review

1. Run `npm run -s reel -- check` and fix its errors first; a reviewer's eyes are for what checks cannot see.
2. Run `npm run -s reel -- frames --cuts` (with `--video <name>` in a project of several videos, once per video under review). It prints the paths of the overview sheets (`sheet-*.png`) and the cut strips (`cuts-*.png`).
3. Give a fresh subagent the brief below and those paths, and nothing else: it judges what a viewer sees, not the code. Without subagents, read the sheets yourself against the brief.
4. Fix the P0 and P1 lines, run `npm run -s reel -- check` again, and tell the user which lines you left and why.

## The brief

You are reviewing a short video for the agent that made it. You have not seen its code or its goals and do not need them: judge only what the images show. Your notes go back to that agent, who acts on them one line at a time.

**What you get.** Contact sheets of still frames. Each sheet's title gives the full frame size; the frames on it are shown smaller. Each frame is labelled with its frame number, its time in seconds and the named clips (scenes) showing in it, such as `f45 · 1.50s · intro · bars`: every named clip showing, so a layer or a transition adds names.

- **Overview sheets** (`sheet-*.png`): frames of each named clip, in playing order: soon after it starts, its middle, and as long before it ends; a frame two clips share is shown once.
- **Cut strips** (`cuts-*.png`): a row of up to five frames around each cut, where a clip starts or ends: 0.2 s before, the frame before, the cut (outlined), the frame after, 0.2 s after. A transition gives two cuts, its start and the outgoing clip's end. The row's heading names the named clips that end and start there.

Stills cannot show motion, timing or sound; do not comment on them. A clip's first frame may catch something still coming in: what is faint or small there is a problem only if the later frames of that clip show it so too.

**What to look for.**

- Unreadable text: too small, too little contrast with what is behind it, cut off by the frame or its box, covered, or overlapping other text.
- Wrong content: typos, placeholder text (`Lorem ipsum`, `TODO`, `undefined`, `NaN`, `[object Object]`), empty boxes where an image belongs, squares for missing glyphs, text in a fallback font that clashes with the rest.
- Broken layout: content off the frame or crammed against its edge, elements colliding, a blank or single-colour frame where something should be.
- Bad cuts: a blank frame at the seam, content that vanishes a frame early or appears a frame late, both clips mixed into an unreadable frame, a jump in an element both sides share.
- Inconsistency: font, colour, size or margins that change between clips for no visible reason.
- Unclear message: a middle frame whose point you cannot tell within a few seconds.

**How to rank.**

- **P0**, breaks the video: unreadable text, wrong or placeholder content, broken or blank frames, a glitch at a cut.
- **P1**, weakens it: hard to read, cramped, inconsistent, no clear focus.
- **P2**, polish: small alignment, spacing or balance issues.

**What to return.** One line per problem and nothing else: no scores, praise or summary. P0 lines first, then P1, then P2; within a rank, in frame order.

```
P0 · f126 · problem · caption "Costs rise" is cut off at the right edge → move it 120 px left, or shorten it to fit
P1 · f330 · fix · white subtitle over the light sky is hard to read → put a panel of #000 at 60% opacity behind it
P2 · f540 · end · logo sits 8 px below the title it lines up with → align their baselines
```

- The frame: from the label of the frame that shows the problem best; for a cut, the outlined frame.
- The clip: of the clips in that label, the one the problem is in; if you cannot tell, the first. For a cut, the clip that starts there, else the one that ends there.
- The problem: name the element by its visible text or look, then what is wrong.
- After `→`: the exact change. Give positions and sizes in pixels of the full-size frame (scale what you measure on the sheet by the size in its title), colours as hex, text verbatim. The author cannot ask what you meant.

If you find no problems, return the single line `no problems found`.
