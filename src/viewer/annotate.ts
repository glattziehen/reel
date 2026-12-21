// Commenting on the stage, after the review overlay of the user's Reveal.js
// template. Paused, the element under the pointer is outlined; a click opens a
// comment box on it, whose breadcrumb retargets an ancestor; a text selection
// is kept as a quote; Shift+click adds elements. The listeners sit on the
// video's document, which the viewer loads afresh on each reload; every
// outline and mark is drawn in the viewer's own layers over the stage; the
// box itself is the viewer's React, which renders `view`.
import type { ReelPage } from "../runtime/index.ts";
import { clipAt } from "./clips.ts";
import {
  WHOLE_FRAME,
  type Comment,
  type CommentBox,
  type CommentStore,
  type Target,
} from "./comments.ts";
import { el, type Box, type Stage } from "./stage.ts";
import { Store } from "./store.ts";

const EXCERPT = 60;

export type AnnotateHost = {
  stage: Stage;
  page(): ReelPage | undefined;
  playing(): boolean;
  pause(): void;
  /** The frame the stage last drew. */
  frame(): number;
  /** Keys pressed in the video's document, handled as the viewer's own. */
  key(event: KeyboardEvent): void;
  /** A mark on the stage was clicked. */
  reveal(comment: Comment): void;
};

/** An unsaved comment: what reopening its element restores. */
type Draft = { note: string; primary: Element; picks: Element[] };

/** The open comment box, as the viewer draws it. */
export type CommentBoxView = {
  /** From the whole video down to the element the box opened on. */
  crumbs: { label: string; title: string }[];
  /** The crumb of the comment's first target. */
  current: number;
  quote: string | undefined;
  note: string;
  /** While the server stores it: typing then would be lost. */
  saving: boolean;
  /** The element's box on screen, which the box sits below or above. */
  at: Box;
  /** Grows each time the note should take the focus. */
  focus: number;
};

export type AnnotateView = {
  box: CommentBoxView | undefined;
  /** Whether a click adds a target, as Shift+click does. */
  multi: boolean;
  /** How many targets Shift+click added. */
  picks: number;
};

export class Annotator {
  readonly view = new Store<AnnotateView>({ box: undefined, multi: false, picks: 0 });
  private readonly hoverLayer: HTMLElement;
  private readonly picksLayer: HTMLElement;
  private readonly marksLayer: HTMLElement;
  private doc: Document | undefined;
  private hovered: Element | null = null;
  /**
   * The element the box opened on; with the quote it keys the draft. The
   * primary element, the anchor or an ancestor, is the comment's first
   * target; picks are the elements Shift+click added.
   */
  private anchor: Element | null = null;
  private primary: Element | null = null;
  /** From the root down to the anchor: what the crumbs retarget to. */
  private chain: Element[] = [];
  private picks: Element[] = [];
  private quote: string | undefined;
  private note = "";
  private saving = false;
  private multi = false;
  /**
   * Counts requests to focus the note. Kept across boxes: a double click
   * closes and reopens one in a single update, which must still move the focus.
   */
  private focusRequests = 0;
  /** Unsaved comments by `draftKey`, in memory only. */
  private readonly drafts = new Map<string, Draft>();
  /** The open box's `draftKey`, taken when it opened: the element may be gone by the time it closes. */
  private openKey = "";
  /** The frame the box opened at: another frame closes it. */
  private openFrame = -1;

  constructor(
    private readonly host: AnnotateHost,
    private readonly store: CommentStore,
  ) {
    const { stage } = host;
    const layer = "comment-layer pointer-events-none absolute inset-0";
    this.hoverLayer = stage.overlay(layer, () => this.drawHover());
    this.picksLayer = stage.overlay(layer, () => this.drawPicks());
    this.marksLayer = stage.overlay(layer, () => this.drawMarks());
  }

  private get isOpen(): boolean {
    return this.anchor !== null;
  }

  /** Select multiple targets: clicks add targets until Esc or a comment. */
  toggleMulti(): void {
    if (this.escape()) return;
    this.host.pause();
    this.multi = true;
    this.publish();
  }

  setNote(note: string): void {
    this.note = note;
    this.publish();
  }

  /** Cancel: drops the draft; Esc and a click elsewhere keep it. */
  cancel(): void {
    this.note = "";
    this.close();
  }

  /** A crumb was chosen: its element becomes the comment's first target. */
  retarget(index: number): void {
    this.primary = this.chain[index] ?? this.primary;
    this.drawPicks();
    this.publish(true);
  }

  /** Tells the viewer what the box shows; `focus` moves the focus to the note. */
  private publish(focus = false): void {
    if (focus) this.focusRequests++;
    const previous = this.view.get().box;
    const box: CommentBoxView | undefined =
      this.anchor === null || this.primary === null
        ? undefined
        : {
            crumbs: this.chain.map((node) => ({
              label: crumbLabel(node, this.chain[0]!),
              title:
                node === this.chain[0]
                  ? "The whole frame"
                  : sourceOf(node).source || node.localName,
            })),
            current: this.chain.indexOf(this.primary),
            quote: this.quote,
            note: this.note,
            saving: this.saving,
            at: previous?.at ?? this.host.stage.toScreen(this.boxOf(this.anchor)),
            focus: this.focusRequests,
          };
    this.view.update({ box, multi: this.multi, picks: this.picks.length });
  }

  /** Listens on a document the stage loaded. */
  attach(win: Window): void {
    const doc = win.document;
    this.doc = doc;
    this.close();
    this.host.stage.interactive = true;
    // A clip's own box fills the canvas and paints nothing, so a later layer
    // would take every click meant for what shows beneath it. A constructed
    // sheet adds no element to the video's document; `:where` lets the
    // author's own pointer-events win.
    const sheet = new (win as Window & typeof globalThis).CSSStyleSheet();
    sheet.replaceSync(
      "[data-reel-stage] [data-reel-clip] { pointer-events: none } :where([data-reel-clip]) > * { pointer-events: auto }",
    );
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    doc.addEventListener("keydown", (event) => this.host.key(event));
    doc.addEventListener("pointermove", (event) => {
      this.hover(this.host.playing() || this.isOpen ? null : this.hit(event));
    });
    doc.documentElement.addEventListener("mouseleave", () => this.hover(null));
    // A click while playing only pauses. A click outside an open box only
    // closes it, keeping its draft. Preventing Shift's mousedown keeps the
    // browser from extending the selection. A double click selects a word
    // and reopens the box with it as the quote.
    let swallowed = false;
    // Capture phase: a handler in the video that stops propagation must not hide a click.
    doc.addEventListener(
      "mousedown",
      (event) => {
        swallowed = false;
        if (event.button !== 0) return;
        if (this.host.playing()) {
          swallowed = true;
          event.preventDefault();
          this.host.pause();
          return;
        }
        if ((event.shiftKey || this.multi) && this.inStage(event.target))
          return event.preventDefault();
        if (!this.isOpen || event.detail > 1) return;
        swallowed = true;
        this.close();
      },
      true,
    );
    doc.addEventListener(
      "click",
      (event) => {
        // A link in the video never navigates the stage.
        event.preventDefault();
        const target = this.hit(event);
        if (swallowed || event.button !== 0 || target === null) return;
        if (event.shiftKey || this.multi) {
          this.picks = this.picks.includes(target)
            ? this.picks.filter((pick) => pick !== target)
            : [...this.picks, target];
          this.openFrame = this.host.frame();
          this.drawPicks();
          this.publish();
          return;
        }
        const selection = win.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        const text = range && !range.collapsed ? collapse(selection!.toString()) : "";
        const container = range?.commonAncestorContainer;
        const holder = this.inStage(
          container?.nodeType === Node.ELEMENT_NODE
            ? container
            : (container?.parentElement ?? null),
        );
        if (text !== "" && holder !== null) this.open(holder, text);
        else this.open(target, undefined);
      },
      true,
    );
  }

  /** A document that failed to boot: nothing to comment on until the next one loads. */
  detach(): void {
    this.close();
    this.hover(null);
    this.doc = undefined;
    this.host.stage.interactive = false;
  }

  /** Comment on selection or frame: on the picks, or else the whole frame. */
  async commentOnSelection(): Promise<void> {
    if (this.root() === null || this.host.page() === undefined) return;
    // Pausing seeks the frame under the playhead; the box opens on that one.
    this.host.pause();
    await this.host.stage.idle();
    const target = this.picks[0] ?? this.root();
    if (target !== null) this.open(target, undefined);
  }

  /** After every seek: a box or picks belong to the frame they were made at. */
  shown(frame: number): void {
    if (frame !== this.openFrame && (this.isOpen || this.picks.length > 0)) this.close();
  }

  /** Play, or a hot update: the elements may change under the box. */
  reset(): void {
    this.hover(null);
    // Marks would take clicks meant to pause.
    if (this.host.playing() && this.marksLayer.childElementCount > 0) this.drawMarks();
    this.escape();
  }

  /** Esc: closes the box, keeping its draft, or drops picks; whether it did. */
  escape(): boolean {
    if (!this.isOpen && this.picks.length === 0 && !this.multi) return false;
    this.close();
    return true;
  }

  /** Draws the numbered marks again, after the comments changed. */
  redraw(): void {
    this.drawMarks();
  }

  private root(): Element | null {
    return this.doc?.querySelector("[data-reel-stage]") ?? null;
  }

  /** A full-frame decorative layer can paint over the entire scene, including its text. */
  private hit(event: MouseEvent): Element | null {
    const target = this.inStage(event.target);
    const decorative = 'img[alt=""], [aria-hidden="true"]';
    if (!target?.matches(decorative)) return target;
    const root = this.root()!;
    const frame = root.getBoundingClientRect();
    for (const layer of root.ownerDocument.elementsFromPoint(event.clientX, event.clientY)) {
      if (!root.contains(layer) || layer === root) break;
      if (!layer.matches(decorative)) return layer;
      const box = layer.getBoundingClientRect();
      if (box.width < frame.width || box.height < frame.height) return layer;
    }
    return target;
  }

  /** `node` if it is an element of the video. */
  private inStage(node: EventTarget | Node | null): Element | null {
    const root = this.root();
    if (root === null || node === null || !("nodeType" in node)) return null;
    return node.nodeType === Node.ELEMENT_NODE && root.contains(node) ? (node as Element) : null;
  }

  private hover(target: Element | null): void {
    if (target === this.hovered) return;
    this.hovered = target;
    this.drawHover();
  }

  private boxOf(element: Element): CommentBox {
    const root = this.root()!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.x - root.x),
      y: Math.round(rect.y - root.y),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
    };
  }

  private outline(element: Element, kind: keyof typeof OUTLINE): HTMLElement {
    const box = this.boxOf(element);
    const outline = el("div", OUTLINE[kind]);
    outline.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;border-width:${2 / this.host.stage.zoom}px`;
    return outline;
  }

  private drawHover(): void {
    const target = this.hovered?.isConnected ? this.hovered : null;
    this.hoverLayer.replaceChildren(...(target === null ? [] : [this.outline(target, "hover")]));
  }

  /** The targets, primary first; a hot update may have replaced picked elements, which drop out. */
  private selected(): Element[] {
    const primary = this.primary;
    const all =
      primary === null ? this.picks : [primary, ...this.picks.filter((pick) => pick !== primary)];
    return all.filter((target) => target.isConnected);
  }

  private drawPicks(): void {
    this.picksLayer.replaceChildren(
      ...this.selected().map((target) => this.outline(target, "picked")),
    );
  }

  /** A numbered mark at each target of the comments made at the frame shown, where it was. */
  private drawMarks(): void {
    const frame = this.host.frame();
    const zoom = this.host.stage.zoom;
    const marks: HTMLElement[] = [];
    if (this.host.playing()) return this.marksLayer.replaceChildren();
    /** Marks already at a corner: the next one there sits beside them. */
    const taken = new Map<string, number>();
    for (const comment of this.store.comments) {
      if (comment.frame !== frame) continue;
      for (const target of comment.targets) {
        const corner = `${target.box.x},${target.box.y}`;
        const beside = taken.get(corner) ?? 0;
        taken.set(corner, beside + 1);
        const mark = el(
          "button",
          "comment-mark pointer-events-auto absolute h-5 min-w-5 cursor-pointer rounded-full bg-primary px-1.5 text-[11px]/5 font-semibold text-primary-foreground shadow-[0_0_0_2px_white]",
          String(comment.id),
        );
        mark.title = `Comment ${comment.id}`;
        mark.dataset["comment"] = String(comment.id);
        // Kept the same size on screen whatever the stage's scale.
        mark.style.cssText = `left:${target.box.x + (beside * 24) / zoom}px;top:${target.box.y}px;transform:translate(-50%, -50%) scale(${1 / zoom})`;
        mark.addEventListener("click", () => this.host.reveal(comment));
        marks.push(mark);
      }
    }
    this.marksLayer.replaceChildren(...marks);
  }

  /**
   * A draft belongs to its element, quote and frame: its picks may not show at
   * another. The element is told by its JSX line and box, which a hot update
   * that remounts it keeps, unlike the node itself.
   */
  private draftKey(target: Element): string {
    const { source, path } = sourceOf(target);
    const { x, y, w, h } = this.boxOf(target);
    return JSON.stringify([source, path, x, y, w, h, this.openFrame, this.quote ?? ""]);
  }

  /** Closing keeps the open comment as a draft; an emptied box drops it. */
  close(): void {
    if (this.anchor !== null) {
      if (this.note.trim() !== "" && this.primary !== null) {
        this.drafts.set(this.openKey, {
          note: this.note,
          primary: this.primary,
          picks: this.picks,
        });
      } else this.drafts.delete(this.openKey);
    }
    this.anchor = null;
    this.primary = null;
    this.chain = [];
    this.multi = false;
    this.picks = [];
    this.quote = undefined;
    this.note = "";
    this.drawPicks();
    this.publish();
  }

  /**
   * The breadcrumb runs from the whole video to the clicked element; a crumb
   * retargets the comment to that ancestor. Picks made before opening join a
   * restored draft's picks.
   */
  private open(target: Element, quote: string | undefined): void {
    const root = this.root()!;
    const chain: Element[] = [];
    for (let node: Element | null = target; node !== null; node = node.parentElement) {
      chain.unshift(node);
      if (node === root) break;
    }
    const picks = this.picks;
    if (this.isOpen) this.close();
    this.picks = picks;
    this.multi = false;
    this.chain = chain;
    this.anchor = target;
    this.quote = quote;
    this.openFrame = this.host.frame();
    this.openKey = this.draftKey(target);
    const draft = this.drafts.get(this.openKey);
    if (draft !== undefined) {
      this.picks = [...draft.picks, ...this.picks.filter((pick) => !draft.picks.includes(pick))];
    }
    this.hover(null);
    this.note = draft?.note ?? "";
    this.primary = draft?.primary.isConnected ? draft.primary : target;
    this.drawPicks();
    this.publish(true);
  }

  /** Saves the comment; the box, or its draft, keeps the text until the server has stored it. */
  async submit(): Promise<void> {
    if (this.saving) return;
    const note = this.note.trim();
    if (note === "") return this.publish(true);
    const page = this.host.page();
    const root = this.root();
    if (page === undefined || root === null || this.primary === null) return this.close();
    const frame = this.host.frame();
    const clip = clipAt(page.clips, page.frames, frame);
    const key = this.openKey;
    // Text typed while it saves would be cleared with what was saved.
    this.saving = true;
    this.publish();
    const saved = await this.store.add({
      frame,
      ...(clip?.name === undefined ? {} : { clip: { name: clip.name, frame: frame - clip.start } }),
      targets: this.selected().map((target) => this.describe(target, root)),
      ...(this.quote === undefined ? {} : { quote: this.quote }),
      note,
    });
    this.saving = false;
    this.publish();
    if (!saved) return;
    // Closed meanwhile by a seek or play, the box left its text as a draft.
    this.drafts.delete(key);
    if (!this.isOpen || this.openKey !== key) return;
    this.doc?.getSelection()?.removeAllRanges();
    this.note = "";
    this.close();
  }

  private describe(element: Element, root: Element): Target {
    if (element === root) {
      return { source: sourceOf(root).source, label: WHOLE_FRAME, text: "", box: this.boxOf(root) };
    }
    const { source, path } = sourceOf(element);
    return {
      source,
      ...(path === undefined ? {} : { path }),
      label: element.hasAttribute("data-reel-clip") ? clipName(element) : element.localName,
      text: excerpt(element),
      box: this.boxOf(element),
    };
  }
}

const OUTLINE = {
  hover: "comment-outline hover absolute rounded-xs border-dashed border-primary",
  picked: "comment-outline picked absolute rounded-xs border-solid border-primary bg-primary/10",
};

/** The element's JSX line, or its nearest ancestor's and the tags from there down to it. */
function sourceOf(element: Element): { source: string; path?: string } {
  const own = element.getAttribute("data-reel-src");
  if (own !== null) return { source: own };
  const holder = element.parentElement?.closest("[data-reel-src]");
  const segments: string[] = [];
  for (
    let node: Element | null = element;
    node !== null && node !== holder;
    node = node.parentElement
  ) {
    segments.unshift(segment(node));
  }
  return { source: holder?.getAttribute("data-reel-src") ?? "", path: segments.join(" > ") };
}

/** A tag, numbered among its siblings of that tag when there are several. */
function segment(element: Element): string {
  const tag = element.localName;
  const same = [...(element.parentElement?.children ?? [])].filter(
    (other) => other.localName === tag,
  );
  return same.length < 2 ? tag : `${tag}:nth-of-type(${same.indexOf(element) + 1})`;
}

function clipName(element: Element): string {
  const name = element.getAttribute("data-reel-name");
  return name === null ? "clip" : `clip ${name}`;
}

function crumbLabel(element: Element, root: Element): string {
  if (element === root) return "video";
  if (element.hasAttribute("data-reel-clip")) return clipName(element);
  const name = element.classList[0];
  return name === undefined ? element.localName : `${element.localName}.${name}`;
}

const collapse = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/** Rendered text, one " / " per line break, so block boundaries stay visible. */
function excerpt(element: Element): string {
  const rendered = (element as Partial<HTMLElement>).innerText;
  const lines = rendered === undefined ? [element.textContent] : rendered.split("\n");
  const text = lines.map(collapse).filter(Boolean).join(" / ");
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text;
}
