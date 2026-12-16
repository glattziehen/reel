// The Comments tab: every review comment with its number, frame and clip,
// targets, quote and note, which edits in place; jump, Copy and Delete per
// comment; Copy all and Clear all for the list. Deleting takes a second click
// and offers Undo. The agent reads the open ones in `.reel/comments.md`.
import { place, targetName, toPrompt, type Comment, type CommentStore } from "./comments.ts";
import { Copy, icon, setLabel, Trash2 } from "./icons.ts";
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
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private disarmClear: () => void;

  constructor(
    private readonly store: CommentStore,
    private readonly host: ListHost,
    /** Where the undo notice shows. */
    toastParent: HTMLElement,
  ) {
    this.element = el("section", "comments");
    const head = el("div", "comments-head");
    head.append(el("span", "spacer"), this.copy, this.clear);
    setLabel(this.copy, Copy, "Copy all");
    this.copy.title = "Copy the open comments as a prompt to paste into an agent";
    this.copy.addEventListener("click", () => {
      const open = this.store.open;
      void this.copyPrompt(open, `Copied ${countLabel(open.length)}`);
    });
    this.element.append(head, this.list);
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

  /** The tab's label: the comments still open. */
  get title(): string {
    return `Comments ${this.store.open.length}`;
  }

  render(): void {
    const empty = this.store.comments.length === 0;
    this.copy.disabled = this.store.open.length === 0;
    this.clear.disabled = empty;
    this.disarmClear();
    if (empty) {
      this.cards.clear();
      this.list.replaceChildren(
        el(
          "li",
          "comments-empty",
          "No comments. Pause, then click an element of the video to comment on it.",
        ),
      );
      return;
    }
    const shown = new Set<number>();
    const items = this.store.comments.map((comment) => {
      shown.add(comment.id);
      // Without the note and done, which change in place: a card being typed in is not rebuilt.
      const { note: _, done: __, ...fixed } = comment;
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

  /** Scrolls to the comment's note and focuses it. */
  focus(comment: Comment): void {
    const note = this.list.querySelector<HTMLTextAreaElement>(
      `[data-comment="${comment.id}"] textarea`,
    );
    note?.scrollIntoView({ block: "nearest" });
    note?.focus();
  }

  /** A comment's card, and how to show a new note or done state on it in place. */
  private card(comment: Comment): { item: HTMLElement; update(comment: Comment): void } {
    const item = el("li", "comment-card");
    item.dataset["comment"] = String(comment.id);
    const top = el("div", "comment-head");
    const jump = el("button", "comment-jump");
    jump.title = "Show this frame";
    jump.append(el("span", "comment-id", String(comment.id)), el("span", "", place(comment)));
    const doneMark = el("span", "comment-done", "done");
    jump.append(doneMark);
    jump.addEventListener("click", () => this.host.jump(comment));
    const copy = el("button", "button small comment-copy");
    setLabel(copy, Copy, "Copy");
    copy.title = "Copy this comment as a prompt to paste into an agent";
    copy.ariaLabel = `Copy comment ${comment.id}`;
    let latest = comment;
    copy.addEventListener("click", () => {
      void this.copyPrompt([latest], `Copied comment ${latest.id}`);
    });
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
    top.append(jump, el("span", "spacer"), copy, remove);
    const targets = el("ul", "comment-targets");
    for (const target of comment.targets) {
      targets.append(el("li", "", targetName(target).replaceAll("`", "")));
    }
    item.append(top, targets);
    if (comment.quote !== undefined) item.append(el("blockquote", "comment-quote", comment.quote));
    const note = el("textarea", "comment-note");
    note.rows = 1;
    note.value = comment.note;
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
    const update = (changed: Comment) => {
      latest = changed;
      stored = changed.note;
      // The server's copy may lag the keys typed since.
      if (note !== document.activeElement) note.value = changed.note;
      const done = changed.done === true;
      item.classList.toggle("done", done);
      doneMark.hidden = !done;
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
