// The findings panel: the latest `reel check`'s findings, and what the viewer
// itself saw (a video that does not boot, a page error, a blocked request).
// Clicking one seeks to it and outlines its element.
import type { Finding } from "../checks/findings.ts";
import { el } from "./stage.ts";

/** A finding as listed: where it came from, and its frames in the video, if it has any there. */
export type Listed = {
  key: string;
  finding: Finding;
  /** `reel check`, or `viewer`. */
  source: string;
  /** `finding.frames` in the video's frames; absent for a static finding or a clip not in the video. */
  at?: [number, number];
};

const ORDER = { error: 0, note: 1 };

export class FindingsPanel {
  readonly element: HTMLElement;
  private readonly count: HTMLElement;
  private readonly list: HTMLElement;
  private selected: string | undefined;

  constructor(
    private readonly select: (item: Listed) => void,
    private readonly fps: () => number,
  ) {
    this.element = el("section", "findings");
    const head = el("div", "findings-head");
    this.count = el("span", "findings-count");
    head.append(this.count);
    this.list = el("ol", "findings-list");
    this.element.append(head, this.list);
  }

  /** `checked`: whether a `reel check` has run, so an empty list means it found nothing. */
  render(items: Listed[], checked: boolean): void {
    const sorted = [...items].sort(
      (a, b) =>
        ORDER[a.finding.severity] - ORDER[b.finding.severity] ||
        (a.at?.[0] ?? Infinity) - (b.at?.[0] ?? Infinity),
    );
    const errors = items.filter((item) => item.finding.severity === "error").length;
    const notes = items.length - errors;
    this.count.textContent =
      items.length === 0
        ? checked
          ? "none"
          : ""
        : `${errors} error${errors === 1 ? "" : "s"} · ${notes} note${notes === 1 ? "" : "s"}`;
    this.count.classList.toggle("bad", errors > 0);
    if (sorted.length === 0) {
      this.list.replaceChildren(
        el(
          "li",
          "findings-empty",
          checked ? "No findings." : "No check yet. Findings show here after reel check runs.",
        ),
      );
      return;
    }
    this.list.replaceChildren(...sorted.map((item) => this.row(item)));
  }

  private row(item: Listed): HTMLElement {
    const { finding } = item;
    const row = el("li", `finding ${finding.severity}`);
    row.tabIndex = 0;
    row.dataset["code"] = finding.code;
    row.classList.toggle("selected", item.key === this.selected);
    const head = el("div", "finding-head");
    head.append(el("span", "finding-code", finding.code));
    if (item.at !== undefined) head.append(el("span", "finding-time", this.span(item.at)));
    const where = [
      finding.file === undefined
        ? undefined
        : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`,
      finding.clip,
    ].filter((part) => part !== undefined);
    row.append(head, el("p", "finding-message", finding.message));
    if (finding.fix !== undefined) row.append(el("p", "finding-fix", `→ ${finding.fix}`));
    row.append(el("p", "finding-where", [...where, item.source].join(" · ")));
    const choose = () => {
      this.selected = item.key;
      for (const other of this.list.querySelectorAll(".selected"))
        other.classList.remove("selected");
      row.classList.add("selected");
      this.select(item);
    };
    row.addEventListener("click", choose);
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter") choose();
    });
    return row;
  }

  private span([first, last]: [number, number]): string {
    const at = `${seconds(first / this.fps())}s`;
    return first === last ? `f${first} · ${at}` : `f${first}–f${last} · ${at}`;
  }
}

export function seconds(t: number): string {
  return t.toFixed(2);
}
