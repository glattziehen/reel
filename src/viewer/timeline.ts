// The timeline under the stage: a ruler with the playhead and finding marks,
// and one block per named clip, a row per nesting depth. Dragging anywhere on
// it scrubs; the playhead's knob shows where to grab.
import type { NamedClip } from "./clips.ts";
import type { ChunkState } from "./protocol.ts";
import { el } from "./stage.ts";

/** A finding's span: frames `first` to `last` inclusive. */
export type Mark = { first: number; last: number; severity: string };

export class Timeline {
  readonly element: HTMLElement;
  private readonly marks: HTMLElement;
  private readonly chunks: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly head: HTMLElement;
  private frames = 1;

  constructor(scrub: (frame: number) => void) {
    this.element = el("div", "timeline");
    const ruler = el("div", "timeline-ruler");
    this.marks = el("div", "timeline-marks");
    this.chunks = el("div", "timeline-chunks");
    ruler.append(this.chunks, this.marks);
    this.rows = el("div", "timeline-rows");
    this.head = el("div", "timeline-head");
    this.element.append(ruler, this.rows, this.head);
    const at = (event: PointerEvent) => {
      const box = this.element.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      return Math.min(this.frames - 1, Math.floor(ratio * this.frames));
    };
    this.element.addEventListener("pointerdown", (event) => {
      this.element.setPointerCapture(event.pointerId);
      this.element.classList.add("scrubbing");
      scrub(at(event));
    });
    this.element.addEventListener("lostpointercapture", () => {
      this.element.classList.remove("scrubbing");
    });
    this.element.addEventListener("pointermove", (event) => {
      if (this.element.hasPointerCapture(event.pointerId)) scrub(at(event));
    });
  }

  private left(frame: number): string {
    return `${(frame / this.frames) * 100}%`;
  }

  setClips(clips: NamedClip[], frames: number): void {
    this.frames = Math.max(1, frames);
    const rows: HTMLElement[] = [];
    for (const { clip, first, end, depth } of clips) {
      rows[depth] ??= el("div", "timeline-row");
      const block = el("div", "timeline-block");
      block.dataset["clip"] = clip.name;
      block.style.left = this.left(first);
      block.style.width = this.left(end - first);
      block.title = `${clip.name}  f${first}–f${end - 1}`;
      block.append(el("span", "", clip.name));
      rows[depth]!.append(block);
    }
    this.rows.replaceChildren(...rows.filter((row) => row !== undefined));
  }

  setMarks(marks: Mark[]): void {
    this.marks.replaceChildren(
      ...marks.map((mark) => {
        const element = el("div", `timeline-mark ${mark.severity}`);
        element.style.left = this.left(mark.first);
        element.style.width = `max(2px, ${this.left(mark.last + 1 - mark.first)})`;
        return element;
      }),
    );
  }

  /** Background drafts: a faint fill where one is ready; elsewhere playback is live. */
  setChunks(chunks: readonly ChunkState[]): void {
    this.chunks.replaceChildren(
      ...chunks.map(({ first, end, state }) => {
        const element = el("div", `timeline-chunk ${state}`);
        element.dataset["state"] = state;
        element.style.left = this.left(first);
        element.style.width = this.left(end - first);
        element.title = `f${first}–f${end - 1}: draft ${state}`;
        return element;
      }),
    );
  }

  /** Moves the playhead to `position`, in frames. */
  setPosition(position: number): void {
    this.head.style.left = this.left(position);
  }
}
