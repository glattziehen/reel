/** One problem reported by any check; the shape every command shares. */
export type Finding = {
  /** Stable snake_case id from the plan's finding catalog. */
  code: string;
  severity: "error" | "warning" | "info";
  /** Span in seconds; absent for static findings. */
  time?: [t0: number, t1: number];
  file?: string;
  line?: number;
  selector?: string;
  rect?: Rect;
  message: string;
  /** Concrete change; absent on info. */
  fix?: string;
};

export type Rect = { x: number; y: number; w: number; h: number };

type Entry = { severity: Finding["severity"]; persist?: number };

/**
 * The plan's finding catalog: each code's severity and, for sampled codes,
 * the shortest span in seconds it must last to be reported. A code without
 * `persist` is reported from a single sample.
 */
export const catalog = {
  nondeterministic_api: { severity: "error" },
  bare_import: { severity: "error" },
  timer_or_raf: { severity: "error" },
  css_transition: { severity: "error" },
  media_playback_call: { severity: "error" },
  gsap_loaded_by_module: { severity: "error" },
  external_url: { severity: "error" },
  missing_file: { severity: "error" },
  scene_export_invalid: { severity: "error" },
  module_cycle: { severity: "error" },
  module_markup_invalid: { severity: "error" },
  host_animation: { severity: "warning" },
  font_not_declared: { severity: "warning" },
  layout_property_tween: { severity: "warning" },
  runtime_error: { severity: "error" },
  network_request_blocked: { severity: "error" },
  nondeterministic_frame: { severity: "error" },
  text_overflow: { severity: "error", persist: 0.2 },
  text_overlap: { severity: "error", persist: 0.5 },
  text_occluded: { severity: "error", persist: 0.5 },
  clipped_by_ancestor: { severity: "warning", persist: 0.5 },
  out_of_canvas: { severity: "warning", persist: 0.5 },
  outside_safe_zone: { severity: "warning", persist: 0.5 },
  text_too_small: { severity: "warning" },
  low_contrast: { severity: "warning", persist: 0.5 },
  line_too_brief: { severity: "warning" },
  dead_stretch: { severity: "warning" },
  first_frame_empty: { severity: "warning" },
  silent_film: { severity: "info" },
  expect_failed: { severity: "error" },
  expect_selector_invalid: { severity: "error" },
  unexpected_change: { severity: "warning" },
  expected_change: { severity: "info" },
  diff_needs_git: { severity: "error" },
  reel_outdated: { severity: "info" },
  word_timestamps_unavailable: { severity: "info" },
} satisfies Record<string, Entry>;

export type Code = keyof typeof catalog;

/** A finding with its severity taken from the catalog. */
export function finding(code: Code, fields: Omit<Finding, "code" | "severity">): Finding {
  return { code, severity: catalog[code].severity, ...fields };
}

/** A finding seen at one sampled time, before samples merge into spans. */
export type Observation = Omit<Finding, "time"> & { t: number };

/**
 * Merges per-sample observations into findings with time spans. Observations
 * of one code at one place (file, line, selector) on consecutive sampled times
 * form one span `[first, last]`; a sampled time without it ends the span. A
 * span shorter than its code's `persist` is dropped. The merged finding keeps
 * the first sample's message and fix and the union of the samples' rects.
 * Findings come out ordered by time, then by first appearance.
 */
export function mergeSamples(sampled: number[], observations: Observation[]): Finding[] {
  const index = new Map(sampled.map((t, i) => [t, i]));
  const groups = new Map<string, Observation[]>();
  for (const observation of observations) {
    if (!index.has(observation.t)) {
      throw new Error(`observation at t=${observation.t}, which was not sampled`);
    }
    const key = JSON.stringify([
      observation.code,
      observation.file,
      observation.line,
      observation.selector,
    ]);
    groups.set(key, [...(groups.get(key) ?? []), observation]);
  }
  const spans: { at: number; finding: Finding }[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.t - b.t);
    let run: Observation[] = [];
    const close = () => {
      if (run.length === 0) return;
      const first = run[0]!;
      const last = run.at(-1)!;
      const persist = (catalog as Record<string, Entry>)[first.code]?.persist ?? 0;
      // Sampled times are frame times; the tolerance only absorbs float error.
      if (last.t - first.t >= persist - 1e-9) {
        const { t: _, rect: __, ...rest } = first;
        const rect = unionRects(run.flatMap((one) => (one.rect === undefined ? [] : [one.rect])));
        spans.push({
          at: first.t,
          finding: { ...rest, time: [first.t, last.t], ...(rect === undefined ? {} : { rect }) },
        });
      }
      run = [];
    };
    for (const observation of group) {
      const previous = run.at(-1);
      if (previous !== undefined && index.get(observation.t)! > index.get(previous.t)! + 1) close();
      if (previous?.t !== observation.t) run.push(observation);
    }
    close();
  }
  // Array.prototype.sort is stable, so ties keep first-appearance order.
  return spans.sort((a, b) => a.at - b.at).map((span) => span.finding);
}

/** The smallest rect holding all `rects`; `undefined` when there are none. */
export function unionRects(rects: Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  const x0 = Math.min(...rects.map((rect) => rect.x));
  const y0 = Math.min(...rects.map((rect) => rect.y));
  const x1 = Math.max(...rects.map((rect) => rect.x + rect.w));
  const y1 = Math.max(...rects.map((rect) => rect.y + rect.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Aborts a command with findings that explain why it cannot go on. */
export class FindingsError extends Error {
  readonly findings: Finding[];

  constructor(findings: Finding[]) {
    super(findings.map((finding) => finding.message).join("\n"));
    this.findings = findings;
  }
}

export function hasErrors(findings: Finding[]): boolean {
  return findings.some((finding) => finding.severity === "error");
}

export function formatFinding(finding: Finding): string {
  const where = [
    finding.file === undefined
      ? undefined
      : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`,
    finding.time === undefined ? undefined : `t=${finding.time[0]}-${finding.time[1]}s`,
    finding.selector,
  ].filter((part) => part !== undefined);
  const head = `${finding.severity} ${finding.code}${where.length > 0 ? ` (${where.join(", ")})` : ""}: ${finding.message}`;
  return finding.fix === undefined ? head : `${head}\n  fix: ${finding.fix}`;
}
