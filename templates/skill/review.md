Read this when inspecting motion, reviewing cuts or addressing preview comments.

# Review

`frames --cuts` outlines each boundary. A transition has two boundaries. Check the settled shot before judging a partial entrance. Stills cannot establish timing or sound.

`inspect --at <frame>` gives exact boxes and JSX locations. `inspect --range <a-b>` reports changes in position, size, opacity and text. Moves show first, middle and last values. Use `--source` or `--clip` to narrow the report and `--json` to expand grouped elements.

For edits intended to stay within a scene, `diff` compares frames against HEAD and flags changes elsewhere.

## Preview comments

Read notes with `comments` each round. Each target includes a source location and frame coordinates. Use the text and box to distinguish elements drawn by the same line.

Inspect the commented video frames with `frames --at <frames>` without `--scene`. If timing shifted, inspect the new positions too. Report fixes and remaining work by comment number. Leave the notes for the reviewer to verify and delete.
