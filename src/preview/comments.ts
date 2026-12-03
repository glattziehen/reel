// A video's review comments on disk: `.reel/comments.json`, which the
// viewer and `reel comments --done` change, and `.reel/comments.md`, the open
// ones as the agent reads them (`comments-<name>.*` for `src/videos/<name>.tsx`). Both are replaced by rename, so a reader
// never sees half a file.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withLock } from "../media/lock.ts";
import { realDirectory } from "../project/config.ts";
import {
  isComment,
  openComments,
  sortComments,
  toMarkdown,
  type Comment,
  type CommentChange,
  type VideoSize,
} from "../viewer/comments.ts";

export type CommentFile = {
  /** The next comment's number: none is given twice, so an old number never names a new note. */
  next: number;
  /** The size and rate the Markdown's intro states, as the viewer last saw them. */
  video: VideoSize;
  comments: Comment[];
};

/** The project's `.reel/`, created as needed; a link there is refused, as for every file the viewer reads. */
export const commentsDir = (root: string): Promise<string> => realDirectory(root, ".reel");

/**
 * `<stem>.json` in `dir` (a video's `comments`); none when it is missing. A file that is not
 * comments throws rather than reading as none, which the next change would
 * write over. A link in its place is not followed.
 */
export async function readComments(dir: string, stem: string): Promise<CommentFile> {
  const path = join(dir, `${stem}.json`);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  if (handle === undefined) {
    return { next: 1, video: { width: 0, height: 0, fps: 0 }, comments: [] };
  }
  let parsed: Partial<CommentFile> | undefined;
  try {
    if ((await handle.stat()).isFile()) {
      parsed = JSON.parse(await handle.readFile("utf8")) as Partial<CommentFile>;
    }
  } catch {
    // Not JSON: reported below.
  } finally {
    await handle.close();
  }
  // Numbers are never given twice: none repeats, and `next` is past them all.
  const numbered = (file: Partial<CommentFile>) => {
    const ids = file.comments!.map((comment) => comment.id);
    return new Set(ids).size === ids.length && ids.every((id) => id < file.next!);
  };
  if (
    parsed === undefined ||
    parsed === null ||
    !Number.isSafeInteger(parsed.next) ||
    parsed.next! < 1 ||
    !isVideo(parsed.video) ||
    !Array.isArray(parsed.comments) ||
    !parsed.comments.every(isComment) ||
    !numbered(parsed)
  ) {
    throw new Error(`${path} is not reel's review comments; fix or delete it`);
  }
  return { next: parsed.next!, video: parsed.video, comments: sortComments(parsed.comments) };
}

/**
 * Applies `change` to what is stored now and writes the result, under a
 * lock: the viewers of several previews and `reel comments --done` may
 * change one project's comments at once. `removed` is for Undo.
 */
export function changeComments(
  dir: string,
  stem: string,
  change: CommentChange,
  video?: VideoSize,
): Promise<{ file: CommentFile; removed?: Comment[] }> {
  const lock = { timeoutMs: 5000, holder: "another reel changing the review comments" };
  return withLock(join(dir, `${stem}.lock`), lock, async () => {
    const stored = await readComments(dir, stem);
    const applied = applyChange(video === undefined ? stored : { ...stored, video }, change);
    await writeComments(dir, stem, applied.file);
    return applied;
  });
}

/**
 * The JSON, then the Markdown made from it. Once the JSON is written the
 * change is made: a failed Markdown write is not reported as a failed
 * change, which a retried Add would repeat. The Markdown is then only behind,
 * and the next change brings it up.
 */
async function writeComments(dir: string, stem: string, file: CommentFile): Promise<void> {
  await replace(dir, `${stem}.json`, `${JSON.stringify(file, null, 2)}\n`);
  await replace(dir, `${stem}.md`, toMarkdown(openComments(file.comments), file.video)).catch(
    () => {},
  );
}

/** Writes a new file (`wx`: never through a link placed there), then renames it over `name`. */
async function replace(dir: string, name: string, text: string): Promise<void> {
  const staged = join(dir, `.${name}-${randomUUID()}.tmp`);
  try {
    await writeFile(staged, text, { flag: "wx" });
    await rename(staged, join(dir, name));
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
}

/** `file` with `change` applied; throws for a number that is not a comment. */
function applyChange(
  file: CommentFile,
  change: CommentChange,
): { file: CommentFile; removed?: Comment[] } {
  const { comments } = file;
  switch (change.op) {
    case "add": {
      const added: Comment = { ...change.comment, id: file.next };
      return {
        file: { ...file, next: file.next + 1, comments: sortComments([...comments, added]) },
      };
    }
    case "note": {
      const edited = comments.map((comment) =>
        comment.id === change.id ? { ...comment, note: change.note } : comment,
      );
      return { file: { ...file, comments: edited } };
    }
    case "done": {
      // Each found is crossed off; one left over is not a comment, and nothing is marked.
      const missing = new Set(change.ids);
      const edited = comments.map((comment) => {
        if (!missing.delete(comment.id)) return comment;
        // Absent rather than false, so a reopened comment reads as one never done.
        const { done: _, ...open } = comment;
        return change.done ? { ...open, done: true } : open;
      });
      const [unknown] = missing;
      if (unknown !== undefined) throw new Error(`there is no comment ${unknown}`);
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
      // Numbers are never given twice, so a removed comment's is still free;
      // one already here, or twice in the batch, comes back once.
      const taken = new Set(comments.map((comment) => comment.id));
      const back = change.comments.filter((comment) => {
        if (taken.has(comment.id) || comment.id >= file.next) return false;
        taken.add(comment.id);
        return true;
      });
      return { file: { ...file, comments: sortComments([...comments, ...back]) } };
    }
  }
}

/** Whether a posted change is well formed; the server takes nothing else. */
export function isChange(value: unknown): value is CommentChange {
  const change = value as Record<string, unknown> | null;
  const ids = () => Array.isArray(change?.["ids"]) && change["ids"].every(Number.isInteger);
  switch (change?.["op"]) {
    case "add":
      return isComment({ ...(change["comment"] as object), id: 1 });
    case "note":
      return Number.isInteger(change["id"]) && typeof change["note"] === "string";
    case "done":
      return ids() && typeof change["done"] === "boolean";
    case "remove":
      return ids();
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
