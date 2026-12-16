# The README's demo video

This project is the video embedded in the repository's `README.md`. The MP4 is not in git: GitHub plays a README video only from its own uploads.

After you change the video:

1. Render it: `npm run -s reel -- render --crf 30` writes `render.mp4`.
2. Upload it to your pull request: `gh pr edit <number> --attach demo/render.mp4`. This appends the video to the PR description.
3. Copy the new `https://github.com/user-attachments/assets/…` link from the PR description and replace the old link in the repository's `README.md`, on its own line.
4. Never commit the MP4.

<!-- reel:begin -->
## Making videos with reel

Before working on the video or preview comments, read `.agents/skills/reel/SKILL.md`.
After you change the video, start `npm run -s reel -- preview` in the background and share its URL, unless the user said they don't want it.
After upgrading reel, run `npm run -s reel -- init` to refresh these instructions.
<!-- reel:end -->
