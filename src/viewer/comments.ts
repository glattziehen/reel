// Review comments: what one records, how they are kept per project, and the
// Markdown the user pastes into the agent. No DOM beyond Storage, so the
// Markdown can be tested on its own.

/** Box in video pixels, origin top left. */
export type CommentBox = { x: number; y: number; w: number; h: number };

/** An element a comment is about. */
export type Target = {
  /** The JSX line that drew it, `src/scenes/title.tsx:12`; its nearest ancestor's when it has none. */
  source: string;
  /** Tags from the element with `source` down to this one, when it has no line of its own. */
  path?: string;
  /** `h2`; `clip label` for a `<Clip>`; `the whole frame` for the video's root. */
  label: string;
  /** Its text, collapsed and cut. */
  text: string;
  box: CommentBox;
};

export type Comment = {
  /** Shown to the user and the agent; kept when others are deleted. */
  id: number;
  /** In the video's frames. */
  frame: number;
  /** The deepest named clip showing on `frame`, and `frame` counted from its start. */
  clip?: { name: string; frame: number };
  targets: Target[];
  quote?: string;
  note: string;
};

/** What the Markdown's intro states. */
export type VideoSize = { width: number; height: number; fps: number };

type Stored = { next: number; comments: Comment[] };

/**
 * The project's comments in `localStorage`, under its path. Two tabs of one
 * project share them: every change starts from what is stored now, so one
 * tab never writes over another's comments or reuses its numbers.
 */
export class CommentStore {
  comments: Comment[] = [];
  private next = 1;
  readonly key: string;
  /** A write failed (storage full or denied): this page's copy is newer than the stored one. */
  private unsaved = false;

  constructor(
    project: string,
    /** Default `localStorage`, read when used: a browser may deny it. */
    private readonly storage?: Pick<Storage, "getItem" | "setItem">,
  ) {
    this.key = `reel-comments:${project}`;
    this.sync();
    // A list emptied and reopened starts again at 1.
    if (this.comments.length === 0) this.next = 1;
  }

  /** Reads what is stored, as another tab may have changed it; keeps this page's copy if storage fails. */
  sync(): void {
    if (this.unsaved) return;
    try {
      const parsed = JSON.parse(
        (this.storage ?? localStorage).getItem(this.key) ?? "null",
      ) as unknown;
      if (parsed === null || typeof parsed !== "object") return;
      const { next, comments } = parsed as Partial<Stored>;
      if (!Array.isArray(comments)) return;
      this.comments = sortComments(comments.filter(isComment));
      const highest = Math.max(0, ...this.comments.map((comment) => comment.id));
      this.next = Math.max(typeof next === "number" ? next : 1, highest + 1, this.next);
    } catch {
      // Denied or unreadable: the comments live on in this page.
    }
  }

  private write(): void {
    try {
      (this.storage ?? localStorage).setItem(
        this.key,
        JSON.stringify({ next: this.next, comments: this.comments }),
      );
      this.unsaved = false;
    } catch {
      this.unsaved = true;
      // Storage full or denied: the comments live on in this page.
    }
  }

  add(comment: Omit<Comment, "id">): Comment {
    this.sync();
    const added = { id: this.next++, ...comment };
    this.comments = sortComments([...this.comments, added]);
    this.write();
    return added;
  }

  setNote(id: number, note: string): void {
    this.sync();
    const comment = this.comments.find((one) => one.id === id);
    if (comment === undefined) return;
    comment.note = note;
    this.write();
  }

  /** Removes comment `id`; returns it as stored, for Undo. */
  remove(id: number): Comment | undefined {
    this.sync();
    const removed = this.comments.find((other) => other.id === id);
    this.comments = this.comments.filter((other) => other.id !== id);
    this.write();
    return removed;
  }

  /** Puts back comments a delete or Clear all removed, beside any written since. */
  restore(comments: Comment[]): void {
    this.sync();
    const kept = new Set(this.comments.map((comment) => comment.id));
    this.comments = sortComments([
      ...comments.filter((comment) => !kept.has(comment.id)),
      ...this.comments,
    ]);
    this.write();
  }

  clear(): Comment[] {
    this.sync();
    const cleared = this.comments;
    this.comments = [];
    this.write();
    return cleared;
  }
}

/** Whether a stored entry has what the list and the Markdown read. */
function isComment(value: unknown): value is Comment {
  const comment = value as Partial<Comment> | null;
  return (
    Number.isInteger(comment?.id) &&
    Number.isInteger(comment?.frame) &&
    typeof comment?.note === "string" &&
    (comment.quote === undefined || typeof comment.quote === "string") &&
    (comment.clip === undefined ||
      (typeof comment.clip?.name === "string" && Number.isInteger(comment.clip.frame))) &&
    Array.isArray(comment.targets) &&
    comment.targets.every(isTarget)
  );
}

function isTarget(value: unknown): value is Target {
  const target = value as Partial<Target> | null;
  const box = target?.box as Partial<CommentBox> | undefined;
  return (
    typeof target?.source === "string" &&
    typeof target.label === "string" &&
    typeof target.text === "string" &&
    (target.path === undefined || typeof target.path === "string") &&
    [box?.x, box?.y, box?.w, box?.h].every((n) => typeof n === "number")
  );
}

/** Frame order, then number. */
function sortComments(comments: Comment[]): Comment[] {
  return comments.sort((a, b) => a.frame - b.frame || a.id - b.id);
}

/** `f45 · label f5`: the frame, and where it falls in the clip showing. */
export function place(comment: Comment): string {
  const clip = comment.clip === undefined ? "" : ` · ${comment.clip.name} f${comment.clip.frame}`;
  return `f${comment.frame}${clip}`;
}

/** How a target is named, in the list and the Markdown. */
export function targetName(target: Target): string {
  if (target.label === WHOLE_FRAME) return WHOLE_FRAME;
  const path = target.path === undefined ? "" : ` › \`${target.path}\``;
  const text = target.text === "" ? "" : ` "${target.text}"`;
  return `\`${target.source}\`${path} ${target.label}${text}`;
}

export const WHOLE_FRAME = "the whole frame";

const countLabel = (count: number) => `${count} comment${count === 1 ? "" : "s"}`;

export function toMarkdown(comments: Comment[], video: VideoSize): string {
  const frame = comments[0]?.frame ?? 0;
  const example = comments.find((comment) => comment.clip !== undefined)?.clip;
  const clip =
    example === undefined
      ? ""
      : `; "${example.name} f${example.frame}" is frame ${example.frame} counted from the start of the named clip ${example.name}`;
  const intro =
    `Review from reel preview: ${countLabel(comments.length)}. f${frame} is frame ${frame} of the video (${video.fps} fps, from 0)${clip}.` +
    ` Boxes are x,y width×height in video pixels (${video.width}×${video.height}, origin top left).` +
    " Each target is the JSX line that drew it.";
  const entries = comments.map((comment) => {
    const targets = comment.targets.map((target) => {
      const { x, y, w, h } = target.box;
      const box = target.label === WHOLE_FRAME ? "" : ` at ${x},${y} ${w}×${h}`;
      return `- ${targetName(target)}${box}`;
    });
    const quote =
      comment.quote === undefined
        ? []
        : ["", ...comment.quote.split("\n").map((line) => `> ${line}`)];
    return [
      `## ${comment.id} · ${place(comment)}`,
      "",
      ...targets,
      ...quote,
      "",
      comment.note.trim(),
    ].join("\n");
  });
  return `${[intro, ...entries].join("\n\n")}\n`;
}
