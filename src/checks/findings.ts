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
  inline_event_handler: { severity: "error" },
  host_animation: { severity: "warning" },
  font_not_declared: { severity: "warning" },
  layout_property_tween: { severity: "warning" },
  runtime_error: { severity: "error" },
  media_unreadable: { severity: "error" },
  animated_image: { severity: "error" },
  image_external_resource: { severity: "error" },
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
  cli_outdated: { severity: "warning" },
  word_timestamps_unavailable: { severity: "info" },
} satisfies Record<string, Entry>;

export type Code = keyof typeof catalog;

/** A finding with its severity taken from the catalog. */
export function finding(code: Code, fields: Omit<Finding, "code" | "severity">): Finding {
  return { code, severity: catalog[code].severity, ...fields };
}

/**
 * A finding seen at one sampled time, before samples merge into spans.
 * `place` tells apart findings that would otherwise share a code, file and
 * selector: two mounts of one module, two assertions on one selector. It
 * never reaches the output.
 */
export type Observation = Omit<Finding, "time"> & { t: number; place?: string };

/**
 * Merges per-sample observations into findings with time spans. Observations
 * of one code at one place (file, line, selector) on one sampled time are one
 * sample, with the union of their rects; on consecutive sampled times they
 * form one span `[first, last]`, and a sampled time without them ends it. A
 * span shorter than its code's `persist` is dropped. The merged finding takes
 * its message and fix from its first sample (the smallest message, when
 * several) and its rect from the union of all. Findings are ordered by start
 * time, then by place, so the output does not depend on the order of the
 * observations.
 */
export function mergeSamples(sampled: number[], observations: Observation[]): Finding[] {
  const index = new Map(sampled.map((t, i) => [t, i]));
  const groups = new Map<string, Map<number, Observation[]>>();
  for (const observation of observations) {
    if (!index.has(observation.t)) {
      throw new Error(`observation at t=${observation.t}, which was not sampled`);
    }
    const key = `${placeKey(observation)} ${observation.place ?? ""}`;
    const byTime = groups.get(key) ?? new Map<number, Observation[]>();
    byTime.set(observation.t, [...(byTime.get(observation.t) ?? []), observation]);
    groups.set(key, byTime);
  }
  const spans: { key: string; finding: Finding }[] = [];
  for (const [key, byTime] of groups) {
    const samples = [...byTime.entries()]
      .sort(([a], [b]) => a - b)
      .map(([t, all]) => {
        const first = [...all].sort((a, b) => compare(a.message, b.message))[0]!;
        return {
          t,
          first,
          rects: all.flatMap((one) => (one.rect === undefined ? [] : [one.rect])),
        };
      });
    let run: typeof samples = [];
    const close = () => {
      if (run.length === 0) return;
      const { first } = run[0]!;
      const t0 = run[0]!.t;
      const t1 = run.at(-1)!.t;
      const persist = (catalog as Record<string, Entry>)[first.code]?.persist ?? 0;
      // Sampled times are frame times; the tolerance only absorbs float error.
      if (t1 - t0 >= persist - 1e-9) {
        const { t: _, rect: __, place: ___, ...rest } = first;
        const rect = unionRects(run.flatMap((one) => one.rects));
        spans.push({
          key,
          finding: { ...rest, time: [t0, t1], ...(rect === undefined ? {} : { rect }) },
        });
      }
      run = [];
    };
    for (const sample of samples) {
      const previous = run.at(-1);
      if (previous !== undefined && index.get(sample.t)! > index.get(previous.t)! + 1) close();
      run.push(sample);
    }
    close();
  }
  return spans
    .sort((a, b) => a.finding.time![0] - b.finding.time![0] || compare(a.key, b.key))
    .map((span) => span.finding);
}

/** Findings without times in a stable order: by place, then code and message. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => compare(placeKey(a), placeKey(b)) || compare(a.message, b.message),
  );
}

function placeKey(finding: Omit<Finding, "time">): string {
  return JSON.stringify([
    finding.code,
    finding.file ?? "",
    finding.line ?? 0,
    finding.selector ?? "",
  ]);
}

/** Code-unit order, the same on every machine; localeCompare depends on the locale. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
    finding.time === undefined
      ? undefined
      : `t=${finding.time.map((t) => Number(t.toFixed(3))).join("-")}s`,
    finding.selector,
  ].filter((part) => part !== undefined);
  const head = `${finding.severity} ${finding.code}${where.length > 0 ? ` (${where.join(", ")})` : ""}: ${finding.message}`;
  return finding.fix === undefined ? head : `${head}\n  fix: ${finding.fix}`;
}
