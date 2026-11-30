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

/** The project's comments in `localStorage`, under its path. */
export class CommentStore {
  comments: Comment[];
  private next: number;
  private readonly key: string;

  constructor(
    project: string,
    private readonly storage: Pick<Storage, "getItem" | "setItem"> = localStorage,
  ) {
    this.key = `reel-comments:${project}`;
    const stored = this.read();
    this.comments = sortComments(stored.comments);
    // A list emptied and reopened starts again at 1.
    const highest = Math.max(0, ...this.comments.map((comment) => comment.id));
    this.next = this.comments.length === 0 ? 1 : Math.max(stored.next, highest + 1);
  }

  private read(): Stored {
    try {
      const parsed = JSON.parse(this.storage.getItem(this.key) ?? "null") as Partial<Stored> | null;
      return { next: parsed?.next ?? 1, comments: parsed?.comments ?? [] };
    } catch {
      return { next: 1, comments: [] };
    }
  }

  save(): void {
    try {
      this.storage.setItem(this.key, JSON.stringify({ next: this.next, comments: this.comments }));
    } catch {
      // Storage full or denied: the comments live on in this page.
    }
  }

  add(comment: Omit<Comment, "id">): Comment {
    const added = { id: this.next++, ...comment };
    this.comments = sortComments([...this.comments, added]);
    this.save();
    return added;
  }

  remove(comment: Comment): void {
    this.comments = this.comments.filter((other) => other !== comment);
    this.save();
  }

  /** Puts back comments a delete or Clear all removed, beside any written since. */
  restore(comments: Comment[]): void {
    this.comments = sortComments([...comments, ...this.comments]);
    this.save();
  }

  clear(): Comment[] {
    const cleared = this.comments;
    this.comments = [];
    this.save();
    return cleared;
  }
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
