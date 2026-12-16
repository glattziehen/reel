import { commentsDir, readComments } from "../../preview/comments.ts";
import { locateVideo } from "../../project/config.ts";
import { toMarkdown } from "../../viewer/comments.ts";
import { defineCommand } from "../command.ts";

export const comments = defineCommand({
  usage: "reel comments [--video <name>] [--json]",
  summary:
    "Print the review comments from reel preview (also in .reel/comments.md, or .reel/comments-<name>.md for src/videos/<name>.tsx).",
  options: {
    video: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    const { root, video } = await locateVideo(".", values.video);
    const dir = await commentsDir(root);
    const file = await readComments(dir, video.comments);
    const text = toMarkdown(file.comments, file.video).trimEnd();
    return { json: { comments: file.comments }, text, findings: [] };
  },
});
