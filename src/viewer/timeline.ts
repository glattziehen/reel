// The timeline under the stage: a ruler with the playhead and finding marks,
// and one block per mount, a row per nesting depth. Dragging anywhere on it
// scrubs.
import type { ModuleInfo } from "../runtime/index.ts";
import { el } from "./stage.ts";

export type Mark = { t0: number; t1: number; severity: string };

export class Timeline {
  readonly element: HTMLElement;
  private readonly marks: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly head: HTMLElement;
  private duration = 1;

  constructor(scrub: (t: number) => void) {
    this.element = el("div", "timeline");
    const ruler = el("div", "timeline-ruler");
    this.marks = el("div", "timeline-marks");
    ruler.append(this.marks);
    this.rows = el("div", "timeline-rows");
    this.head = el("div", "timeline-head");
    this.element.append(ruler, this.rows, this.head);
    const at = (event: PointerEvent) => {
      const box = this.element.getBoundingClientRect();
      return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * this.duration;
    };
    this.element.addEventListener("pointerdown", (event) => {
      this.element.setPointerCapture(event.pointerId);
      scrub(at(event));
    });
    this.element.addEventListener("pointermove", (event) => {
      if (this.element.hasPointerCapture(event.pointerId)) scrub(at(event));
    });
  }

  /** Draws a block per mount below the shown module; the shown module alone when it has none. */
  setModules(modules: ModuleInfo[], duration: number): void {
    this.duration = duration > 0 ? duration : 1;
    const depth = new Map<string, number>();
    const rows: HTMLElement[] = [];
    for (const module of modules) {
      const level = module.parentId === null ? 0 : depth.get(module.parentId)! + 1;
      depth.set(module.id, level);
      if (level === 0 && modules.length > 1) continue;
      const row = Math.max(0, level - (modules.length > 1 ? 1 : 0));
      rows[row] ??= el("div", "timeline-row");
      const block = el("div", "timeline-block");
      block.style.left = `${(module.start / this.duration) * 100}%`;
      block.style.width = `${((module.end - module.start) / this.duration) * 100}%`;
      block.title = `${module.path || "."}  ${module.start.toFixed(2)}–${module.end.toFixed(2)} s`;
      block.append(el("span", "", module.path.split("/").at(-1) || "."));
      rows[row]!.append(block);
    }
    this.rows.replaceChildren(...rows.filter((row) => row !== undefined));
  }

  setMarks(marks: Mark[]): void {
    this.marks.replaceChildren(
      ...marks.map((mark) => {
        const element = el("div", `timeline-mark ${mark.severity}`);
        element.style.left = `${(mark.t0 / this.duration) * 100}%`;
        element.style.width = `max(2px, ${((mark.t1 - mark.t0) / this.duration) * 100}%)`;
        return element;
      }),
    );
  }

  setTime(t: number): void {
    this.head.style.left = `${(t / this.duration) * 100}%`;
  }
}
