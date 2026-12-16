import { Copy, icon, setLabel, Trash2 } from "./icons.ts";
import { WHOLE_FRAME, targetName, toPrompt, type Comment, type CommentStore } from "./comments.ts";
import { el } from "./stage.ts";

const ARMED_MS = 3000;
const TOAST_MS = 5000;

export type ListHost = {
  /** Seeks to the comment's frame, paused. */
  jump(comment: Comment): void;
};

export class CommentList {
  readonly element: HTMLElement;
  private readonly list = el("ol", "comment-list");
  private readonly copy = el("button", "button small comments-copy");
  private readonly clear = el("button", "button small");
  private readonly toast = el("div", "comment-toast");
  /** Each comment's card, kept while its comment is unchanged but for the note. */
  private readonly cards = new Map<
    number,
    { key: string; item: HTMLElement; update(comment: Comment): void }
  >();
  private current?: Comment;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private disarmClear: () => void;

  constructor(
    private readonly store: CommentStore,
    private readonly host: ListHost,
    /** Where the undo notice shows. */
    toastParent: HTMLElement,
  ) {
    this.element = el("section", "comments");
    const actions = el("div", "comments-actions");
    actions.append(this.copy, this.clear);
    setLabel(this.copy, Copy, "Copy all");
    this.copy.addEventListener("click", () =>
      this.copyPrompt(this.store.comments, `Copied ${countLabel(this.store.comments.length)}`),
    );
    this.element.append(this.list, actions);
    this.toast.hidden = true;
    toastParent.append(this.toast);
    this.disarmClear = guard(
      this.clear,
      "Clear all",
      () => `Clear ${this.store.comments.length}?`,
      async () => {
        const cleared = await this.store.remove(this.store.comments.map((comment) => comment.id));
        if (cleared.length === 0) return;
        this.notify(`Cleared ${countLabel(cleared.length)}`, () => this.store.restore(cleared));
      },
    );
    this.render();
  }

  get title(): string {
    return `Comments ${this.store.comments.length}`;
  }

  render(): void {
    const empty = this.store.comments.length === 0;
    this.copy.hidden = this.clear.hidden = empty;
    this.disarmClear();
    if (empty) {
      this.cards.clear();
      this.list.replaceChildren(el("li", "comments-empty", "Pause and click to comment"));
      return;
    }
    const shown = new Set<number>();
    const items = this.store.comments.map((comment) => {
      shown.add(comment.id);
      // Keep the focused textarea mounted while its note changes.
      const { note: _, ...fixed } = comment;
      const key = JSON.stringify(fixed);
      let card = this.cards.get(comment.id);
      if (card?.key !== key) {
        card = { key, ...this.card(comment) };
        this.cards.set(comment.id, card);
      }
      card.update(comment);
      return card.item;
    });
    for (const id of this.cards.keys()) if (!shown.has(id)) this.cards.delete(id);
    // Only what moved is moved, so a note being typed in keeps its focus and caret.
    // A static list: removing from the live `children` while iterating would skip one.
    for (const child of this.list.querySelectorAll(":scope > *")) {
      if (!items.includes(child as HTMLElement)) child.remove();
    }
    items.forEach((item, index) => {
      const at = this.list.children[index];
      if (at !== item) this.list.insertBefore(item, at ?? null);
    });
  }

  navigate(frame: number, forward: boolean): void {
    const { comments } = this.store;
    // The focused row breaks ties when several notes share the playhead's frame.
    const id = this.current?.frame === frame ? this.current.id : undefined;
    const next = forward
      ? (comments.find((c) => c.frame > frame || (c.frame === frame && (!id || c.id > id))) ??
        comments[0])
      : (comments.findLast((c) => c.frame < frame || (c.frame === frame && (!id || c.id < id))) ??
        comments.at(-1));
    if (!next) return;
    this.host.jump(next);
    const item = this.cards.get(next.id)!.item;
    item.scrollIntoView({ block: "nearest" });
    item.querySelector<HTMLButtonElement>(".comment-jump")?.focus({ preventScroll: true });
  }

  /** Scrolls to the comment's note and focuses it. */
  focus(comment: Comment): void {
    const note = this.list.querySelector<HTMLTextAreaElement>(
      `[data-comment="${comment.id}"] textarea`,
    );
    note?.scrollIntoView({ block: "nearest" });
    note?.focus();
  }

  /** A comment's card, and how to show a new note on it in place. */
  private card(comment: Comment): { item: HTMLElement; update(comment: Comment): void } {
    const item = el("li", "comment-card");
    item.addEventListener("focusin", () => (this.current = comment));
    item.dataset["comment"] = String(comment.id);
    const top = el("div", "comment-head");
    const jump = el("button", "comment-jump");
    jump.title = "Show this frame";
    jump.append(el("span", "comment-id", `#${comment.id}`), el("span", "", `f${comment.frame}`));
    if (comment.clip)
      jump.append(el("span", "comment-clip", `${comment.clip.name} f${comment.clip.frame}`));
    jump.addEventListener("click", () => this.host.jump(comment));
    const remove = el("button", "button small comment-delete");
    remove.ariaLabel = `Delete comment ${comment.id}`;
    guard(
      remove,
      "Delete",
      () => "Delete?",
      async () => {
        const removed = await this.store.remove([comment.id]);
        if (removed.length === 0) return;
        this.notify(`Deleted comment ${comment.id}`, () => this.store.restore(removed));
      },
    );
    const copy = el("button", "button small comment-copy");
    setLabel(copy, Copy, "Copy");
    copy.ariaLabel = `Copy comment ${comment.id}`;
    top.append(jump, el("span", "spacer"), copy, remove);
    const targets = el("ul", "comment-targets");
    for (const target of comment.targets) {
      if (target.label === WHOLE_FRAME) continue;
      targets.append(el("li", "", targetName(target).replaceAll("`", "")));
    }
    item.append(top);
    if (comment.quote !== undefined) item.append(el("blockquote", "comment-quote", comment.quote));
    const note = el("textarea", "comment-note");
    note.rows = 1;
    note.ariaLabel = `Comment ${comment.id}`;
    note.value = comment.note;
    copy.addEventListener("click", () =>
      this.copyPrompt([{ ...comment, note: note.value }], `Copied comment ${comment.id}`),
    );
    // Grows with its text (`field-sizing` in the stylesheet).
    note.addEventListener("input", () => {
      this.store.setNote(comment.id, note.value);
    });
    let stored = comment.note;
    // Edits from another tab are held back while focused; leaving shows them.
    note.addEventListener("blur", () => {
      if (!this.store.typing(comment.id)) note.value = stored;
    });
    item.append(note);
    if (targets.childElementCount) item.append(targets);
    const update = (latest: Comment) => {
      stored = latest.note;
      // The server's copy may lag the keys typed since.
      if (note !== document.activeElement) note.value = latest.note;
    };
    return { item, update };
  }

  private async copyPrompt(comments: Comment[], copied: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(toPrompt(comments));
      this.notify(copied);
    } catch (error) {
      // Otherwise the clipboard keeps what it had, and that is what gets pasted.
      this.notify(`Not copied: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** A short notice under the stage, with Undo when `undo` is given. */
  notify(text: string, undo?: () => void): void {
    clearTimeout(this.toastTimer);
    this.toast.replaceChildren(el("span", "", text));
    if (undo !== undefined) {
      const button = el("button", "comment-undo", "Undo");
      button.addEventListener("click", () => {
        this.toast.hidden = true;
        undo();
      });
      this.toast.append(button);
    }
    this.toast.hidden = false;
    this.toastTimer = setTimeout(() => (this.toast.hidden = true), TOAST_MS);
  }
}

const countLabel = (count: number) => `${count} comment${count === 1 ? "" : "s"}`;

/**
 * The first click arms `button` for a few seconds while a bar drains; a
 * second click runs `act`. Returns the disarm function.
 */
function guard(
  button: HTMLButtonElement,
  label: string,
  armed: () => string,
  act: () => unknown,
): () => void {
  const text = el("span", "", label);
  button.classList.add("arm");
  button.style.setProperty("--armed-ms", `${ARMED_MS}ms`);
  button.append(el("span", "arm-bar"), icon(Trash2), text);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    clearTimeout(timer);
    button.classList.remove("armed");
    text.textContent = label;
  };
  button.addEventListener("click", () => {
    if (!button.classList.contains("armed")) {
      button.classList.add("armed");
      text.textContent = armed();
      timer = setTimeout(disarm, ARMED_MS);
      return;
    }
    disarm();
    act();
  });
  return disarm;
}
