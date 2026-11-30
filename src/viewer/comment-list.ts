// The Comments tab: every review comment with its number, frame and clip,
// targets, quote and note, which edits in place; jump, Copy and Delete per
// comment, Copy all and Clear all for the list. Deleting takes a second click
// and offers Undo.
import {
  place,
  targetName,
  toMarkdown,
  type Comment,
  type CommentStore,
  type VideoSize,
} from "./comments.ts";
import { el } from "./stage.ts";

const ARMED_MS = 3000;
const TOAST_MS = 5000;

export type ListHost = {
  video(): VideoSize;
  /** Seeks to the comment's frame, paused. */
  jump(comment: Comment): void;
  /** The comments changed: marks on the stage and the timeline follow. */
  changed(): void;
};

export class CommentList {
  readonly element: HTMLElement;
  private readonly list = el("ol", "comment-list");
  private readonly clear = el("button", "button");
  private readonly copyAll = el("button", "button primary comment-copy-all", "Copy all");
  private readonly toast = el("div", "comment-toast");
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
    head.append(el("span", "spacer"), this.clear, this.copyAll);
    this.element.append(head, this.list);
    this.toast.hidden = true;
    toastParent.append(this.toast);
    this.copyAll.addEventListener(
      "click",
      () => void this.copy(this.copyAll, "Copy all", this.store.comments),
    );
    this.disarmClear = guard(
      this.clear,
      "Clear all",
      () => `Clear ${this.store.comments.length}?`,
      () => {
        const cleared = this.store.clear();
        this.changed();
        this.notify(`Cleared ${countLabel(cleared.length)}`, () => {
          this.store.restore(cleared);
          this.changed();
        });
      },
    );
    this.render();
  }

  /** The tab's label. */
  get title(): string {
    return `Comments ${this.store.comments.length}`;
  }

  render(): void {
    const empty = this.store.comments.length === 0;
    this.clear.disabled = empty;
    this.copyAll.disabled = empty;
    this.disarmClear();
    if (empty) {
      this.list.replaceChildren(
        el(
          "li",
          "comments-empty",
          "No comments. Pause, then click an element of the video to comment on it.",
        ),
      );
      return;
    }
    // A note being edited keeps its focus and caret when another comment changes.
    const active = document.activeElement;
    const editing =
      active instanceof HTMLTextAreaElement && this.list.contains(active)
        ? {
            id: active.closest<HTMLElement>("[data-comment]")?.dataset["comment"],
            start: active.selectionStart,
            end: active.selectionEnd,
          }
        : undefined;
    this.list.replaceChildren(...this.store.comments.map((comment) => this.card(comment)));
    if (editing === undefined) return;
    const note = this.list.querySelector<HTMLTextAreaElement>(
      `[data-comment="${editing.id}"] textarea`,
    );
    note?.focus();
    note?.setSelectionRange(editing.start, editing.end);
  }

  /** Scrolls to the comment's note and focuses it. */
  focus(comment: Comment): void {
    const note = this.list.querySelector<HTMLTextAreaElement>(
      `[data-comment="${comment.id}"] textarea`,
    );
    note?.scrollIntoView({ block: "nearest" });
    note?.focus();
  }

  private changed(): void {
    this.render();
    this.host.changed();
  }

  private card(comment: Comment): HTMLElement {
    const item = el("li", "comment-card");
    item.dataset["comment"] = String(comment.id);
    const top = el("div", "comment-head");
    const jump = el("button", "comment-jump");
    jump.title = "Show this frame";
    jump.append(el("span", "comment-id", String(comment.id)), el("span", "", place(comment)));
    jump.addEventListener("click", () => this.host.jump(comment));
    const copy = el("button", "button small", "Copy");
    copy.ariaLabel = `Copy comment ${comment.id}`;
    // By number: an edit or another tab may have replaced the record.
    copy.addEventListener("click", () => {
      const current = this.store.comments.find((one) => one.id === comment.id);
      void this.copy(copy, "Copy", current === undefined ? [] : [current]);
    });
    const remove = el("button", "button small comment-delete");
    remove.ariaLabel = `Delete comment ${comment.id}`;
    guard(
      remove,
      "Delete",
      () => "Delete?",
      () => {
        const removed = this.store.remove(comment.id);
        this.changed();
        if (removed === undefined) return;
        this.notify(`Deleted comment ${comment.id}`, () => {
          this.store.restore([removed]);
          this.changed();
        });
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
    item.append(note);
    return item;
  }

  /** Puts `comments` on the clipboard as Markdown; the button confirms. */
  private async copy(button: HTMLButtonElement, label: string, comments: Comment[]): Promise<void> {
    try {
      await navigator.clipboard.writeText(toMarkdown(comments, this.host.video()));
    } catch (error) {
      this.notify(`Copy failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = label), 1500);
  }

  /** A short notice under the stage, with Undo when `undo` is given. */
  private notify(text: string, undo?: () => void): void {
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
  act: () => void,
): () => void {
  const text = el("span", "", label);
  button.classList.add("arm");
  button.style.setProperty("--armed-ms", `${ARMED_MS}ms`);
  button.append(el("span", "arm-bar"), text);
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
