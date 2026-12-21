// The video runs in a same-origin iframe that loads the page capture loads,
// booted live, so its document is capture's: none of the viewer's styles or
// key handlers reach it. Same origin, so `seek` is a direct call on the
// iframe's window: no message round trip.
import type { PageFinding, ReelPage } from "../runtime/index.ts";
import { PAGE_PATH } from "./protocol.ts";

type FrameWindow = Window & typeof globalThis;

export type Booted = { page: ReelPage; window: FrameWindow } | { findings: PageFinding[] };

/** Box in canvas pixels. */
export type Box = { x: number; y: number; w: number; h: number };

export class Stage {
  readonly element: HTMLElement;
  private readonly frame: HTMLIFrameElement;
  private readonly layer: HTMLElement;
  private readonly marks: HTMLElement;
  private width = 1920;
  private height = 1080;
  private scale = 1;
  private page: ReelPage | undefined;
  private wanted: number | undefined;
  private running: Promise<void> | undefined;
  private outlined: () => (Element | Box)[] = () => [];
  /** Redrawn after every seek and resize, since elements move and marks scale. */
  private readonly drawers: (() => void)[] = [];
  /** Counts documents, so the wait for one that a later one replaced gives up. */
  private loads = 0;

  constructor(
    /** The name of the project's video the page mounts. */
    video: string,
    /** Called once each document has booted or failed: the first, and every reload the bundler asks for. */
    private readonly booted: (result: Booted) => void,
    /** Called after every seek that completed, with the frame it showed. */
    private readonly shown: (frame: number) => void,
    /** Called when a seek rejects; the error carries `finding` for the video's failure. */
    private readonly failed: (error: unknown, frame: number) => void,
  ) {
    // The clip margin lets the layer's shadow show past the stage's edge.
    this.element = el("div", "stage absolute inset-4 overflow-clip [overflow-clip-margin:16px]");
    this.layer = el(
      "div",
      "stage-layer absolute top-1/2 left-1/2 origin-center shadow-[0_1px_12px_rgb(0_0_0/0.18)]",
    );
    this.frame = el("iframe", "stage-frame pointer-events-none block size-full border-0 bg-white");
    this.frame.title = "video";
    this.frame.tabIndex = -1;
    this.marks = el("div", "stage-marks pointer-events-none absolute inset-0 overflow-hidden");
    this.layer.append(this.frame, this.marks);
    this.element.append(this.layer);
    this.frame.addEventListener("load", () => void this.boot());
    this.frame.src = `${PAGE_PATH}?video=${encodeURIComponent(video)}`;
    this.resize(this.width, this.height);
    new ResizeObserver(() => this.fit()).observe(this.element);
  }

  /** The iframe's window, for its events. */
  get window(): FrameWindow | undefined {
    return (this.frame.contentWindow as FrameWindow | null) ?? undefined;
  }

  /** Loads the page again. */
  reload(): void {
    this.window?.location.reload();
  }

  private async boot(): Promise<void> {
    const load = ++this.loads;
    this.page = undefined;
    // A seek still pending in the replaced document never resolves here; the new one starts its own.
    this.running = undefined;
    const win = this.frame.contentWindow as FrameWindow;
    // The runtime boots after the load event.
    while (win.__reel === undefined && win.__reelFindings === undefined) {
      if (load !== this.loads) return;
      await new Promise((done) => requestAnimationFrame(done));
    }
    if (load !== this.loads) return;
    if (win.__reel === undefined) {
      this.booted({ findings: win.__reelFindings! });
      return;
    }
    this.page = win.__reel;
    this.resize(this.page.width, this.page.height);
    this.booted({ page: this.page, window: win });
  }

  /** Sizes the canvas, as the video's `<Reel>` gives it. */
  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.frame.width = String(width);
    this.frame.height = String(height);
    this.fit();
  }

  /**
   * Shows `frame`. While a seek runs, later requests replace each other and
   * only the latest runs next: a slow frame drops the ones in between.
   */
  seek(frame: number): void {
    this.wanted = frame;
    if (this.running !== undefined) return;
    const running = this.pump(this.loads).finally(() => {
      if (this.running === running) this.running = undefined;
    });
    this.running = running;
  }

  /** Whether a seek is running or waiting. */
  get busy(): boolean {
    return this.running !== undefined;
  }

  /** Resolves when no seek is running or waiting. */
  async idle(): Promise<void> {
    while (this.running !== undefined) await this.running;
  }

  /** Runs the wanted seeks in document `load`; stops once another document replaced it. */
  private async pump(load: number): Promise<void> {
    while (this.wanted !== undefined && this.page !== undefined && load === this.loads) {
      const frame = this.wanted;
      this.wanted = undefined;
      try {
        await this.page.seek(frame);
        if (load !== this.loads) return;
        this.drawMarks();
        this.shown(frame);
        for (const draw of this.drawers) draw();
      } catch (error) {
        if (load === this.loads) this.failed(error, frame);
      }
    }
  }

  /**
   * A layer over the canvas, in canvas pixels, that `draw` fills again after
   * every seek and resize. Outside the video's document, so nothing a
   * command captures shows it.
   */
  overlay(className: string, draw: () => void): HTMLElement {
    const layer = el("div", className);
    this.layer.append(layer);
    this.drawers.push(draw);
    return layer;
  }

  /** On screen, one canvas pixel is this many CSS pixels of the viewer. */
  get zoom(): number {
    return this.scale;
  }

  /** A box in canvas pixels, in the viewer's viewport. */
  toScreen(box: Box): Box {
    const at = this.frame.getBoundingClientRect();
    return {
      x: at.x + box.x * this.scale,
      y: at.y + box.y * this.scale,
      w: box.w * this.scale,
      h: box.h * this.scale,
    };
  }

  /** Whether the video's document takes pointer events, for comments. */
  set interactive(on: boolean) {
    this.frame.classList.toggle("pointer-events-none", !on);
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
        const mark = el(
          "div",
          "stage-mark absolute border-solid border-primary shadow-[0_0_0_9999px_rgb(0_0_0/0.08),inset_0_0_0_1px_rgb(255_255_255/0.6)]",
        );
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
    for (const draw of this.drawers) draw();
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
