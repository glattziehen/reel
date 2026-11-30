import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type Rect = { x: number; y: number; w: number; h: number };

/** One problem reported by any check; the shape every command shares. */
export type Finding = {
  /** Stable snake_case id from the plan's finding catalog. */
  code: string;
  severity: "error" | "warning" | "info";
  /** Span in frames of the video (of the clip, with `--scene`); absent for static findings. */
  frames?: [first: number, last: number];
  /** Name of the innermost named clip showing the element. */
  clip?: string;
  /** Source location; for a measured finding, the JSX element that rendered the element. */
  file?: string;
  line?: number;
  rect?: Rect;
  message: string;
  /** Concrete change; absent on info. */
  fix?: string;
};

type Entry = { severity: Finding["severity"]; persist?: number };

/**
 * The plan's finding catalog: each code's severity and, for sampled codes,
 * the shortest span in seconds it must last to be reported. A code without
 * `persist` is reported from a single sample.
 */
export const catalog = {
  nondeterministic_api: { severity: "error" },
  timer_or_raf: { severity: "error" },
  css_transition: { severity: "error" },
  media_playback_call: { severity: "error" },
  external_url: { severity: "error" },
  type_error: { severity: "error" },
  timeline_invalid: { severity: "error" },
  timeline_cut: { severity: "warning" },
  media_added_late: { severity: "error" },
  missing_file: { severity: "error" },
  font_not_declared: { severity: "warning" },
  runtime_error: { severity: "error" },
  media_ends_early: { severity: "warning" },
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
  mostly_still: { severity: "warning" },
  first_frame_empty: { severity: "warning" },
  silent_film: { severity: "info" },
  unexpected_change: { severity: "warning" },
  expected_change: { severity: "info" },
  diff_needs_git: { severity: "error" },
  word_timestamps_unavailable: { severity: "info" },
} satisfies Record<string, Entry>;

export type Code = keyof typeof catalog;

/** A finding with its severity taken from the catalog. */
export function finding(code: Code, fields: Omit<Finding, "code" | "severity">): Finding {
  return { code, severity: catalog[code].severity, ...fields };
}

/**
 * A finding seen at one sampled frame, before samples merge into spans.
 * `place` tells apart findings that would otherwise share a code, file and
 * line: two elements a list renders from one JSX line. It never reaches the
 * output.
 */
export type Observation = Omit<Finding, "frames"> & { frame: number; place?: string };

/**
 * Merges per-sample observations into findings with frame spans.
 * Observations of one code at one place (file, line, clip, `place`) on one
 * sampled frame are one sample, with the union of their rects; on
 * consecutive sampled frames they form one span `[first, last]`, and a
 * sampled frame without them ends it. A span shorter than its code's
 * `persist` (seconds, at `fps`) is dropped. The merged finding takes its
 * message and fix from its first sample (the smallest message, when
 * several) and its rect from the union of all. Findings are ordered by
 * first frame, then by place, so the output does not depend on the order of
 * the observations.
 */
export function mergeSamples(
  sampled: number[],
  observations: Observation[],
  fps: number,
): Finding[] {
  const index = new Map(sampled.map((frame, i) => [frame, i]));
  const groups = new Map<string, Map<number, Observation[]>>();
  for (const observation of observations) {
    if (!index.has(observation.frame)) {
      throw new Error(`observation at frame ${observation.frame}, which was not sampled`);
    }
    const key = `${placeKey(observation)} ${observation.place ?? ""}`;
    const byFrame = groups.get(key) ?? new Map<number, Observation[]>();
    byFrame.set(observation.frame, [...(byFrame.get(observation.frame) ?? []), observation]);
    groups.set(key, byFrame);
  }
  const spans: { key: string; finding: Finding }[] = [];
  for (const [key, byFrame] of groups) {
    const samples = [...byFrame.entries()]
      .sort(([a], [b]) => a - b)
      .map(([frame, all]) => ({
        frame,
        first: [...all].sort((a, b) => compare(a.message, b.message))[0]!,
        rects: all.flatMap((one) => (one.rect === undefined ? [] : [one.rect])),
      }));
    let run: typeof samples = [];
    const close = () => {
      if (run.length === 0) return;
      const { first } = run[0]!;
      const from = run[0]!.frame;
      const to = run.at(-1)!.frame;
      const persist = (catalog as Record<string, Entry>)[first.code]?.persist ?? 0;
      if ((to - from) / fps >= persist - 1e-9) {
        const { frame: _, rect: __, place: ___, ...rest } = first;
        const rect = unionRects(run.flatMap((one) => one.rects));
        spans.push({
          key,
          finding: { ...rest, frames: [from, to], ...(rect === undefined ? {} : { rect }) },
        });
      }
      run = [];
    };
    for (const sample of samples) {
      const previous = run.at(-1);
      if (previous !== undefined && index.get(sample.frame)! > index.get(previous.frame)! + 1) {
        close();
      }
      run.push(sample);
    }
    close();
  }
  return spans
    .sort((a, b) => a.finding.frames![0] - b.finding.frames![0] || compare(a.key, b.key))
    .map((span) => span.finding);
}

/** Findings without frames in a stable order: by place, then code and message. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => compare(placeKey(a), placeKey(b)) || compare(a.message, b.message),
  );
}

/** Each finding once: every worker reports what its own page saw. */
export function dedupeFindings(findings: Finding[]): Finding[] {
  return [...new Map(findings.map((one) => [JSON.stringify(one), one])).values()];
}

function placeKey(finding: Omit<Finding, "frames">): string {
  return JSON.stringify([finding.code, finding.file ?? "", finding.line ?? 0, finding.clip ?? ""]);
}

/** Code-unit order, the same on every machine; localeCompare depends on the locale. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The smallest rect holding all `rects`; `undefined` when there are none. */
function unionRects(rects: Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const rect of rects) {
    x0 = Math.min(x0, rect.x);
    y0 = Math.min(y0, rect.y);
    x1 = Math.max(x1, rect.x + rect.w);
    y1 = Math.max(y1, rect.y + rect.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Writes `report` as `.reel/findings.json` in the project, through a rename,
 * so a reader (the preview) never sees half a file.
 */
export async function writeFindings(root: string, report: unknown): Promise<void> {
  const dir = join(root, ".reel");
  await mkdir(dir, { recursive: true });
  const staged = join(dir, `.findings-${process.pid}.json`);
  await writeFile(staged, `${JSON.stringify(report, null, 2)}\n`);
  await rename(staged, join(dir, "findings.json"));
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
    finding.frames === undefined
      ? undefined
      : finding.frames[0] === finding.frames[1]
        ? `f${finding.frames[0]}`
        : `f${finding.frames[0]}–f${finding.frames[1]}`,
    finding.clip,
  ].filter((part) => part !== undefined);
  // One line each, whatever the page put in an error's message; JSON keeps it whole.
  const line = (text: string) => text.replace(/\s*\n\s*/g, " ");
  const head = `${finding.severity} ${finding.code}${where.length > 0 ? ` (${where.join(", ")})` : ""}: ${line(finding.message)}`;
  return finding.fix === undefined ? head : `${head}\n  fix: ${line(finding.fix)}`;
}
