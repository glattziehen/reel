// The composition runs in a same-origin iframe that loads the very page
// capture loads (minus capture mode), so its document is capture's: the
// runtime hoists @font-face rules and links shared :root tokens into it, and
// none of the viewer's styles or key handlers reach it. Same origin, so
// `seek` is a direct call on the iframe's window: no message round trip.
import type { Finding } from "../checks/findings.ts";
import { PAGE_PATH } from "../runtime/protocol.ts";
import type { ReelPage } from "../runtime/index.ts";

type FrameWindow = Window & typeof globalThis;

export type Loaded = { page: ReelPage } | { findings: Finding[] };

/** Box in canvas pixels. */
export type Box = { x: number; y: number; w: number; h: number };

export class Stage {
  readonly element: HTMLElement;
  private readonly frame: HTMLIFrameElement;
  private readonly layer: HTMLElement;
  private readonly marks: HTMLElement;
  private scale = 1;
  private page: ReelPage | undefined;
  private wanted: number | undefined;
  private running: Promise<void> | undefined;
  private outlined: () => (Element | Box)[] = () => [];
  /** Counts loads, so a load that a later one replaced gives up. */
  private loads = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
    /** Called after every seek that completed, with the time it showed. */
    private readonly shown: (t: number) => void,
    /** Called when a seek rejects; the error carries `finding` for a module's failure. */
    private readonly failed: (error: unknown, t: number) => void,
  ) {
    this.element = el("div", "stage");
    this.layer = el("div", "stage-layer");
    this.frame = document.createElement("iframe");
    this.frame.className = "stage-frame";
    this.frame.title = "composition";
    this.frame.tabIndex = -1;
    this.frame.width = String(width);
    this.frame.height = String(height);
    this.marks = el("div", "stage-marks");
    this.layer.append(this.frame, this.marks);
    this.element.append(this.layer);
    new ResizeObserver(() => this.fit()).observe(this.element);
  }

  /**
   * Loads module `path` in a fresh document; resolves once it has built or
   * failed, or with no findings once a later load replaced it.
   */
  async load(path: string): Promise<Loaded> {
    const load = ++this.loads;
    this.page = undefined;
    this.outline(() => []);
    this.frame.src = `${PAGE_PATH}?live=1&module=${encodeURIComponent(path)}`;
    await new Promise((done) => this.frame.addEventListener("load", done, { once: true }));
    const win = this.frame.contentWindow as FrameWindow;
    // The runtime builds after the load event; the iframe's own clock is frozen, ours is not.
    while (win.__reel === undefined && win.__reelFindings === undefined) {
      if (load !== this.loads) return { findings: [] };
      await new Promise((done) => requestAnimationFrame(done));
    }
    if (load !== this.loads) return { findings: [] };
    if (win.__reel === undefined) return { findings: win.__reelFindings! };
    this.page = win.__reel;
    return { page: this.page };
  }

  /** The iframe's window, for its error events. */
  get window(): FrameWindow | undefined {
    return (this.frame.contentWindow as FrameWindow | null) ?? undefined;
  }

  /**
   * Shows time `t`. While a seek runs, later requests replace each other and
   * only the latest runs next: a slow frame drops the ones in between.
   */
  seek(t: number): void {
    this.wanted = t;
    this.running ??= this.pump().finally(() => (this.running = undefined));
  }

  /** Whether a seek is running or waiting. */
  get busy(): boolean {
    return this.running !== undefined;
  }

  /** Resolves when no seek is running or waiting. */
  async idle(): Promise<void> {
    while (this.running !== undefined) await this.running;
  }

  private async pump(): Promise<void> {
    while (this.wanted !== undefined && this.page !== undefined) {
      const t = this.wanted;
      this.wanted = undefined;
      try {
        await this.page.seek(t);
        this.drawMarks();
        this.shown(t);
      } catch (error) {
        this.failed(error, t);
      }
    }
  }

  /** Outlines what `targets` returns, read again after every seek, since elements move. */
  outline(targets: () => (Element | Box)[]): void {
    this.outlined = targets;
    this.drawMarks();
  }

  private drawMarks(): void {
    const boxes = this.outlined().map((target) => {
      // The iframe's elements are not instances of this window's Element.
      if (!("getBoundingClientRect" in target)) return target;
      const rect = target.getBoundingClientRect();
      return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
    });
    this.marks.replaceChildren(
      ...boxes.map((box) => {
        const mark = el("div", "stage-mark");
        mark.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;border-width:${2 / this.scale}px`;
        return mark;
      }),
    );
  }

  /** Scales the canvas to fit the stage area. */
  private fit(): void {
    const { clientWidth, clientHeight } = this.element;
    this.scale = Math.min(clientWidth / this.width, clientHeight / this.height);
    if (!(this.scale > 0)) return;
    this.layer.style.width = `${this.width}px`;
    this.layer.style.height = `${this.height}px`;
    this.layer.style.transform = `translate(-50%, -50%) scale(${this.scale})`;
    this.drawMarks();
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== undefined) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
