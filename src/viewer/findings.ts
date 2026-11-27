// The findings panel: the latest batch of every checked module, and what the
// viewer itself saw (a module that does not mount, a page error, a blocked
// request). Clicking one seeks to it and outlines its element.
import type { Finding } from "../checks/findings.ts";
import { el } from "./stage.ts";

/** A finding as listed: where it came from, and its time in the shown module, if it is in it. */
export type Listed = {
  key: string;
  finding: Finding;
  /** `check chapters/02 · fast`, or `viewer`. */
  source: string;
  /** `finding.time` moved into the shown module's seconds; absent when it does not show there. */
  at?: [number, number];
};

const ORDER = { error: 0, warning: 1, info: 2 };

export class FindingsPanel {
  readonly element: HTMLElement;
  private readonly count: HTMLElement;
  private readonly list: HTMLElement;
  private selected: string | undefined;

  constructor(private readonly select: (item: Listed) => void) {
    this.element = el("aside", "findings");
    const head = el("div", "findings-head");
    this.count = el("span", "findings-count");
    head.append(el("h2", "", "Findings"), this.count);
    this.list = el("ol", "findings-list");
    this.element.append(head, this.list);
  }

  render(items: Listed[], checking: boolean): void {
    const sorted = [...items].sort(
      (a, b) =>
        ORDER[a.finding.severity] - ORDER[b.finding.severity] ||
        (a.at?.[0] ?? Infinity) - (b.at?.[0] ?? Infinity),
    );
    const errors = items.filter((item) => item.finding.severity === "error").length;
    this.count.textContent = checking
      ? "checking…"
      : items.length === 0
        ? "none"
        : `${errors} error${errors === 1 ? "" : "s"} · ${items.length} total`;
    this.count.classList.toggle("bad", errors > 0);
    if (sorted.length === 0) {
      this.list.replaceChildren(
        el("li", "findings-empty", checking ? "Checking…" : "No findings."),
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
    if (item.at !== undefined) head.append(el("span", "finding-time", span(item.at)));
    const where = [
      finding.file === undefined
        ? undefined
        : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`,
      finding.selector,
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
}

function span([t0, t1]: [number, number]): string {
  return t0 === t1 ? `${seconds(t0)} s` : `${seconds(t0)}–${seconds(t1)} s`;
}

export function seconds(t: number): string {
  return String(Number(t.toFixed(2)));
}
