Read this when the user asks you to address preview comments.

# Preview comments

1. Run `npm run -s reel -- comments` each round. With several videos add `--video <name>` to every command.
2. Read each note with all its targets. In `## 3 · f45 · label f5`, 3 is the comment ID, 45 the video frame and 5 the local frame of clip `label`. Locate the JSX by file and line. Use the quoted text, element path and box to distinguish repeated elements.
3. Address the notes together. Run `check`, then open the commented frames with e.g. `frames --at 45,150`. Use video frames without `--scene`. If timing shifted, inspect the new positions too.
4. Mark only verified fixes with `comments --done 3,4`. Leave unresolved comments open and tell the user why.
