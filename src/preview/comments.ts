// The project's review comments on disk: `.reel/comments.json`, which the
// viewer and `reel comments --done` change, and `.reel/comments.md`, the open
// ones as the agent reads them. Both are replaced by rename, so a reader
// never sees half a file.
import { constants } from "node:fs";
import { open, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isComment,
  sortComments,
  toMarkdown,
  type Comment,
  type CommentChange,
  type VideoSize,
} from "../viewer/comments.ts";

export type CommentFile = {
  /** The next comment's number: a delete does not free one. */
  next: number;
  /** The size and rate the Markdown's intro states, as the viewer last saw them. */
  video: VideoSize;
  comments: Comment[];
};

export const COMMENTS_JSON = "comments.json";
export const COMMENTS_MD = "comments.md";

/**
 * `comments.json` in `dir` (the project's `.reel/`); none when it is missing
 * or not comments. A link in its place, which could lead out of the project,
 * is not followed.
 */
export async function readComments(dir: string): Promise<CommentFile> {
  const none: CommentFile = { next: 1, video: { width: 0, height: 0, fps: 0 }, comments: [] };
  try {
    const handle = await open(join(dir, COMMENTS_JSON), constants.O_RDONLY | constants.O_NOFOLLOW);
    let text: string;
    try {
      if (!(await handle.stat()).isFile()) return none;
      text = await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
    const parsed = JSON.parse(text) as Partial<CommentFile>;
    if (!Array.isArray(parsed.comments)) return none;
    const comments = sortComments(parsed.comments.filter(isComment));
    const highest = Math.max(0, ...comments.map((comment) => comment.id));
    return {
      next: Math.max(Number.isInteger(parsed.next) ? parsed.next! : 1, highest + 1),
      video: isVideo(parsed.video) ? parsed.video : none.video,
      comments,
    };
  } catch {
    return none;
  }
}

/** Writes the Markdown, then the JSON: a watcher of the JSON sees both done. */
export async function writeComments(dir: string, file: CommentFile): Promise<void> {
  const pending = file.comments.filter((comment) => comment.done !== true);
  await replace(dir, COMMENTS_MD, toMarkdown(pending, file.video));
  await replace(dir, COMMENTS_JSON, `${JSON.stringify(file, null, 2)}\n`);
}

async function replace(dir: string, name: string, text: string): Promise<void> {
  const staged = join(dir, `.${name}-${process.pid}.tmp`);
  await writeFile(staged, text);
  await rename(staged, join(dir, name));
}

/** `file` with `change` applied; `added` and `removed` as stored, for the viewer. */
export function applyChange(
  file: CommentFile,
  change: CommentChange,
): { file: CommentFile; added?: Comment; removed?: Comment[] } {
  const { comments } = file;
  switch (change.op) {
    case "add": {
      // A list emptied and commented on again starts again at 1.
      const id = comments.length === 0 ? 1 : file.next;
      const added: Comment = { ...change.comment, id };
      return {
        file: { ...file, next: id + 1, comments: sortComments([...comments, added]) },
        added,
      };
    }
    case "note":
    case "done": {
      const edit = (comment: Comment): Comment => {
        if (change.op === "note") return { ...comment, note: change.note };
        const edited = { ...comment };
        // Absent rather than false, so an open comment reads as one never done.
        if (change.done) edited.done = true;
        else delete edited.done;
        return edited;
      };
      const edited = comments.map((comment) =>
        comment.id === change.id ? edit(comment) : comment,
      );
      return { file: { ...file, comments: edited } };
    }
    case "remove": {
      const ids = new Set(change.ids);
      return {
        file: { ...file, comments: comments.filter((comment) => !ids.has(comment.id)) },
        removed: comments.filter((comment) => ids.has(comment.id)),
      };
    }
    case "restore": {
      // Beside any written since; a number taken meanwhile keeps its comment.
      const taken = new Set(comments.map((comment) => comment.id));
      const back = change.comments.filter((comment) => !taken.has(comment.id));
      const highest = Math.max(0, ...back.map((comment) => comment.id));
      return {
        file: {
          ...file,
          next: Math.max(file.next, highest + 1),
          comments: sortComments([...comments, ...back]),
        },
      };
    }
  }
}

/** Whether a posted change is well formed; the server takes nothing else. */
export function isChange(value: unknown): value is CommentChange {
  const change = value as Record<string, unknown> | null;
  switch (change?.["op"]) {
    case "add":
      return isComment({ ...(change["comment"] as object), id: 0 });
    case "note":
      return Number.isInteger(change["id"]) && typeof change["note"] === "string";
    case "done":
      return Number.isInteger(change["id"]) && typeof change["done"] === "boolean";
    case "remove":
      return Array.isArray(change["ids"]) && change["ids"].every(Number.isInteger);
    case "restore":
      return Array.isArray(change["comments"]) && change["comments"].every(isComment);
    default:
      return false;
  }
}

export function isVideo(value: unknown): value is VideoSize {
  const video = value as Partial<VideoSize> | null;
  return [video?.width, video?.height, video?.fps].every(
    (n) => typeof n === "number" && Number.isFinite(n) && n >= 0,
  );
}
