import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { applyChange, readComments, writeComments } from "../../preview/comments.ts";
import { locateProject } from "../../project/config.ts";
import { toMarkdown } from "../../viewer/comments.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

export const comments = defineCommand({
  usage: "reel comments [--done <n,…>] [--json]",
  summary:
    "Print the open review comments from reel preview (also in .reel/comments.md); --done marks comments fixed, and the viewer shows it.",
  options: {
    done: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    const done =
      values.done === undefined
        ? []
        : values.done
            .split(",")
            .map((part) => parseNumber("done", part, { integer: true, min: 1 }));
    const dir = join(await locateProject("."), ".reel");
    let file = await readComments(dir);
    for (const id of done) {
      if (!file.comments.some((comment) => comment.id === id)) {
        throw new UsageError(`there is no comment ${id}`);
      }
      file = applyChange(file, { op: "done", id, done: true }).file;
    }
    if (done.length > 0) {
      await mkdir(dir, { recursive: true });
      await writeComments(dir, file);
    }
    const open = file.comments.filter((comment) => comment.done !== true);
    const text =
      done.length === 0
        ? toMarkdown(open, file.video).trimEnd()
        : `Marked ${done.join(", ")} done. ${open.length === 0 ? "None open." : `Open: ${open.map((comment) => comment.id).join(", ")}.`}`;
    return { json: { comments: open }, text, findings: [] };
  },
});
