import { changeComments, commentsDir, readComments } from "../../preview/comments.ts";
import { locateVideo } from "../../project/config.ts";
import { openComments, toMarkdown } from "../../viewer/comments.ts";
import { defineCommand, parseNumber } from "../command.ts";

export const comments = defineCommand({
  usage: "reel comments [--video <name>] [--done <n,…>] [--json]",
  summary:
    "Print the open review comments from reel preview (also in .reel/comments.md, or .reel/comments-<name>.md for src/videos/<name>.tsx); --done marks comments fixed, and the viewer shows it.",
  options: {
    video: { type: "string" },
    done: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    const { root, video } = await locateVideo(".", values.video);
    const dir = await commentsDir(root);
    const ids = values.done
      ?.split(",")
      .map((part) => parseNumber("done", part, { integer: true, min: 1 }));
    // Throws, exiting 2, when a number is not a comment: nothing is marked then.
    const file =
      ids === undefined
        ? await readComments(dir, video.comments)
        : (await changeComments(dir, video.comments, { op: "done", ids, done: true })).file;
    const open = openComments(file.comments);
    const left =
      open.length === 0 ? "None open." : `Open: ${open.map((one) => one.id).join(", ")}.`;
    const text =
      ids === undefined
        ? toMarkdown(open, file.video).trimEnd()
        : `Marked ${ids.join(", ")} done. ${left}`;
    return { json: { comments: open }, text, findings: [] };
  },
});
