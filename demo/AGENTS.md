# The README's demo video

This project is the video embedded in the repository's `README.md`. The MP4 is not in git: GitHub plays a README video only from its own uploads.

After you change the video:

1. Render it: `npm run -s reel -- render --crf 30` writes `render.mp4`.
2. Upload it to your pull request: `gh pr edit <number> --attach demo/render.mp4`. This appends the video to the PR description.
3. Copy the new `https://github.com/user-attachments/assets/…` link from the PR description and replace the old link in the repository's `README.md`, on its own line.
4. Never commit the MP4.

<!-- reel:begin -->
## Making videos with reel

Before creating, editing or reviewing a video, read `.agents/skills/reel/SKILL.md`.
Run commands with `npm run -s reel -- <command>`.

After edits, run `check` and open the sheets from `frames`. Render an MP4 only on request.

For preview comments, follow `.agents/skills/reel/comments.md`.
After upgrading reel, run `npm run -s reel -- init` to refresh these instructions.
<!-- reel:end -->
