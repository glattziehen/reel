// Review comments: what one records, the viewer's copy of them, and the
// Markdown the agent reads in `.reel/comments.md`. The DOM is touched only
// when the viewer's store is made, so the server and `reel comments` share it.
import { COMMENTS_PATH } from "./protocol.ts";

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
  /** The agent marked it fixed (`reel comments --done`), or the user did. */
  done?: boolean;
};

/** What the Markdown's intro states; `name` only in a project of several videos. */
export type VideoSize = { width: number; height: number; fps: number; name?: string };

/**
 * The comments as the viewer shows them. `rev` grows with every change, so a
 * tab drops an older copy; `project` is the project's path, since another
 * project's preview may later serve the same port.
 */
export type CommentState = {
  project: string;
  /** The name of the video they are on: each video has comments of its own. */
  video: string;
  rev: number;
  comments: Comment[];
};

/** One change the viewer asks the server for. */
export type CommentChange =
  | { op: "add"; comment: Omit<Comment, "id" | "done"> }
  | { op: "note"; id: number; note: string }
  | { op: "done"; ids: number[]; done: boolean }
  | { op: "remove"; ids: number[] }
  /** Puts back comments a delete or Clear all removed, numbers kept. */
  | { op: "restore"; comments: Comment[] };

/** What the viewer posts: a change, the video it is on and its size for the Markdown's intro, and the project it shows. */
export type CommentRequest = {
  change: CommentChange;
  name: string;
  video: VideoSize;
  project: string;
};

export type CommentReply = { state: CommentState; removed?: Comment[] } | { error: string };

/**
 * The viewer's copy of its video's comments. The server owns them, in
 * the video's comments file: every change is posted to it, in order, and every
 * tab gets the result over the socket, so two tabs never reuse a number.
 */
export class CommentStore {
  comments: Comment[] = [];
  private rev = -1;
  private queue: Promise<unknown> = Promise.resolve();
  /** Notes typed but not yet posted, by comment. */
  private readonly notes = new Map<number, string>();

  /** The project the page was served for, from its `reel-project` meta tag. */
  private readonly project =
    document.querySelector<HTMLMetaElement>('meta[name="reel-project"]')?.content ?? "";

  constructor(
    private readonly host: {
      /** The name of the video shown, whose comments these are. */
      name: string;
      video(): VideoSize;
      /** The comments changed, here or in another tab or by `reel comments --done`. */
      changed(): void;
      failed(message: string): void;
    },
  ) {}

  /** A new connection to the server, which may have restarted and counts revisions afresh. */
  connected(): void {
    this.rev = -1;
  }

  /** The latest comments, from the socket or a reply; an older copy is dropped. */
  receive(state: CommentState): void {
    // Another project's preview took the port: this page shows a project it no longer serves.
    if (state.project !== this.project) return location.reload();
    if (state.video !== this.host.name || state.rev <= this.rev) return;
    this.rev = state.rev;
    this.comments = state.comments;
    this.host.changed();
  }

  get open(): Comment[] {
    return openComments(this.comments);
  }

  /** Whether the server stored it. */
  async add(comment: Omit<Comment, "id" | "done">): Promise<boolean> {
    return (await this.send({ op: "add", comment })) !== undefined;
  }

  /**
   * Saves the note. Keys typed while a save waits replace its text, so a
   * slow disk gets one write per wait, not one per key.
   */
  setNote(id: number, note: string): void {
    const waiting = this.notes.has(id);
    this.notes.set(id, note);
    if (waiting) return;
    void this.send(() => {
      const latest = this.notes.get(id)!;
      this.notes.delete(id);
      return { op: "note", id, note: latest };
    });
  }

  setDone(id: number, done: boolean): void {
    void this.send({ op: "done", ids: [id], done });
  }

  /** Whether keys typed in comment `id`'s note wait to be posted. */
  typing(id: number): boolean {
    return this.notes.has(id);
  }

  /** Removes the comments; resolves to them as stored, for Undo. */
  async remove(ids: number[]): Promise<Comment[]> {
    return (await this.send({ op: "remove", ids }))?.removed ?? [];
  }

  restore(comments: Comment[]): void {
    void this.send({ op: "restore", comments });
  }

  /** Posts after the previous change ends, so changes land in order; a function is read when its turn comes. */
  private send(
    change: CommentChange | (() => CommentChange),
  ): Promise<Extract<CommentReply, { state: CommentState }> | undefined> {
    const sent = this.queue.then(async () => {
      try {
        const response = await fetch(COMMENTS_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            change: typeof change === "function" ? change() : change,
            name: this.host.name,
            video: this.host.video(),
            project: this.project,
          } satisfies CommentRequest),
        });
        const reply = (await response.json()) as CommentReply;
        if ("error" in reply) throw new Error(reply.error);
        this.receive(reply.state);
        return reply;
      } catch (error) {
        this.host.failed(error instanceof Error ? error.message : String(error));
        return undefined;
      }
    });
    this.queue = sent;
    return sent;
  }
}

/** Whether a stored entry has what the list and the Markdown read. */
export function isComment(value: unknown): value is Comment {
  const comment = value as Partial<Comment> | null;
  return (
    Number.isSafeInteger(comment?.id) &&
    comment!.id! >= 1 &&
    Number.isInteger(comment?.frame) &&
    typeof comment?.note === "string" &&
    (comment.done === undefined || typeof comment.done === "boolean") &&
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
export function sortComments(comments: Comment[]): Comment[] {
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

export const openComments = (comments: Comment[]): Comment[] =>
  comments.filter((comment) => comment.done !== true);

/**
 * The open comments as a prompt to paste into an agent, one block each:
 * where, the targets, the quote, the note, then a rule. Unlike the Markdown
 * it carries no intro, numbers or boxes, which only `.reel/comments.md`'s
 * reader can act on.
 */
export function toPrompt(comments: Comment[]): string {
  return comments
    .map((comment) => {
      const clip =
        comment.clip === undefined
          ? ""
          : `, frame ${comment.clip.frame} of clip ${comment.clip.name}`;
      const targets = comment.targets.map((target) => targetName(target).replaceAll("`", ""));
      const quote = comment.quote === undefined ? [] : ["", quoted(comment.quote)];
      return [
        `(frame ${comment.frame}${clip})`,
        ...targets,
        ...quote,
        "",
        comment.note.trim(),
        "",
        "---",
        "",
      ].join("\n");
    })
    .join("\n");
}

const quoted = (text: string) =>
  text
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");

/** `.reel/comments.md`: the open comments, for the agent. */
export function toMarkdown(comments: Comment[], video: VideoSize): string {
  if (comments.length === 0) return "No open review comments from reel preview.\n";
  const frame = comments[0]?.frame ?? 0;
  const example = comments.find((comment) => comment.clip !== undefined)?.clip;
  const clip =
    example === undefined
      ? ""
      : `; "${example.name} f${example.frame}" is frame ${example.frame} counted from the start of the named clip ${example.name}`;
  const intro =
    `Review from reel preview: ${countLabel(comments.length)} open${video.name === undefined ? "" : ` on the video ${video.name} (--video ${video.name})`}. f${frame} is frame ${frame} of the video (${video.fps} fps, from 0)${clip}.` +
    ` Boxes are x,y width×height in video pixels (${video.width}×${video.height}, origin top left).` +
    " Each target is the JSX line that drew it." +
    " Once one is fixed, mark it done: `npm run -s reel -- comments --done <number>`.";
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
