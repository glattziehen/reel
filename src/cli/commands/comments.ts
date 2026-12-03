import { changeComments, commentsDir, readComments } from "../../preview/comments.ts";
import { locateProject } from "../../project/config.ts";
import { toMarkdown } from "../../viewer/comments.ts";
import { defineCommand, parseNumber } from "../command.ts";

export const comments = defineCommand({
  usage: "reel comments [--done <n,…>] [--json]",
  summary:
    "Print the open review comments from reel preview (also in .reel/comments.md); --done marks comments fixed, and the viewer shows it.",
  options: {
    done: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    const dir = await commentsDir(await locateProject("."));
    if (values.done === undefined) {
      const file = await readComments(dir);
      const open = file.comments.filter((comment) => comment.done !== true);
      return {
        json: { comments: open },
        text: toMarkdown(open, file.video).trimEnd(),
        findings: [],
      };
    }
    const ids = values.done
      .split(",")
      .map((part) => parseNumber("done", part, { integer: true, min: 1 }));
    // Throws, exiting 2, when a number is not a comment: nothing is marked then.
    const { file } = await changeComments(dir, { op: "done", ids, done: true });
    const open = file.comments.filter((comment) => comment.done !== true);
    const left =
      open.length === 0 ? "None open." : `Open: ${open.map((one) => one.id).join(", ")}.`;
    return {
      json: { comments: open },
      text: `Marked ${ids.join(", ")} done. ${left}`,
      findings: [],
    };
  },
});
