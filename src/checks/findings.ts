import { mkdir, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ClipInfo } from "../runtime/index.ts";
import type { Rect } from "../runtime/probe.ts";
import { union } from "./text.ts";

export type { Rect };

/** One problem reported by any check; the shape every command shares. */
export type Finding = {
  /** Stable snake_case id from `catalog`. */
  code: string;
  /** `error`: the render is wrong whatever the author meant; `note`: advice the author may overrule. */
  severity: "error" | "note";
  /** Span in frames of the video (of the clip, with `--scene`); absent for static findings. */
  frames?: [first: number, last: number];
  /** Name of the innermost named clip showing the element. */
  clip?: string;
  /** `frames` counted from `clip`'s first frame, as `useFrame()` counts in it; with both. */
  clipFrames?: [first: number, last: number];
  /** Source location; for a measured finding, the JSX element that rendered the element. */
  file?: string;
  line?: number;
  rect?: Rect;
  message: string;
  /** Concrete change; on a note, a suggestion for when its problem was not intended. */
  fix?: string;
};

type Entry = { severity: Finding["severity"]; persist?: number };

/**
 * The finding catalog: each code's severity and, for sampled codes,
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
  timeline_cut: { severity: "note" },
  media_added_late: { severity: "error" },
  missing_file: { severity: "error" },
  font_not_declared: { severity: "note" },
  runtime_error: { severity: "error" },
  media_ends_early: { severity: "note" },
  transition_same_footage: { severity: "note" },
  media_unreadable: { severity: "error" },
  animated_image: { severity: "error" },
  image_external_resource: { severity: "error" },
  network_request_blocked: { severity: "error" },
  nondeterministic_frame: { severity: "error" },
  text_overflow: { severity: "note", persist: 0.2 },
  text_overlap: { severity: "note", persist: 0.5 },
  out_of_canvas: { severity: "note", persist: 0.5 },
  text_too_small: { severity: "note" },
  line_too_brief: { severity: "note" },
  dead_stretch: { severity: "note" },
  silent_film: { severity: "note" },
  unexpected_change: { severity: "note" },
  expected_change: { severity: "note" },
  diff_needs_git: { severity: "error" },
  word_timestamps_unavailable: { severity: "note" },
  voice_buried: { severity: "note" },
  mix_overload: { severity: "note" },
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
        const rect = union(run.flatMap((one) => one.rects));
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

/** Findings without frames in a stable order: by code and place, then message. */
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
export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Writes `report` to `file` in the project (a video's `findings`, such as
 * `.reel/findings.json`), through a rename, so a reader (the preview) never
 * sees half a file.
 */
export async function writeFindings(root: string, file: string, report: unknown): Promise<void> {
  const path = join(root, file);
  await mkdir(dirname(path), { recursive: true });
  const staged = join(dirname(path), `.${basename(path)}-${process.pid}`);
  await writeFile(staged, `${JSON.stringify(report, null, 2)}\n`);
  await rename(staged, path);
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

/**
 * `findings` with `clipFrames` on each that has frames and a clip.
 * `first` is the video frame their frames count from: the scope's first.
 */
export function withClipFrames(
  findings: Finding[],
  clips: readonly ClipInfo[],
  first: number,
): Finding[] {
  const starts = new Map(
    clips.flatMap((clip) => (clip.name === undefined ? [] : [[clip.name, clip.start]])),
  );
  return findings.map((finding) => {
    const start = finding.clip === undefined ? undefined : starts.get(finding.clip);
    if (finding.frames === undefined || start === undefined) return finding;
    const shift = first - start;
    return { ...finding, clipFrames: [finding.frames[0] + shift, finding.frames[1] + shift] };
  });
}

function formatFinding(finding: Finding): string {
  const span = (frames: [number, number], label: (frame: number) => string) =>
    frames[0] === frames[1] ? label(frames[0]) : `${label(frames[0])}–${label(frames[1])}`;
  const where = [
    finding.file === undefined
      ? undefined
      : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`,
    finding.frames === undefined ? undefined : span(finding.frames, (frame) => `f${frame}`),
    finding.clip === undefined
      ? undefined
      : finding.clipFrames === undefined
        ? finding.clip
        : `${finding.clip} ${span(finding.clipFrames, (frame) => (frame < 0 ? `${frame}` : `+${frame}`))}`,
    finding.rect === undefined
      ? undefined
      : `${finding.rect.w}×${finding.rect.h} px at ${finding.rect.x},${finding.rect.y}`,
  ].filter((part) => part !== undefined);
  // One line each, whatever the page put in an error's message; JSON keeps it whole.
  const line = (text: string) => text.replace(/\s*\n\s*/g, " ");
  const head = `${finding.severity} ${finding.code}${where.length > 0 ? ` (${where.join(", ")})` : ""}: ${line(finding.message)}`;
  if (finding.fix === undefined) return head;
  // A note's fix is a suggestion: worded so a design kept on purpose needs no change.
  return `${head}\n  ${finding.severity === "error" ? "fix" : "if not intended"}: ${line(finding.fix)}`;
}

/** Findings of one code in one clip printed before the rest of them are counted in one line. */
const SHOWN_PER_GROUP = 3;

/**
 * The findings as text lines, `SHOWN_PER_GROUP` per code and clip, then one
 * line per group counting the rest: a crowded scene's hundred overlaps fill
 * no context. `--json` lists every finding.
 */
export function formatFindings(
  findings: Finding[],
  suffix?: (finding: Finding) => string,
): string[] {
  const counts = new Map<string, number>();
  const lines: string[] = [];
  for (const one of findings) {
    const key = `${one.code}${one.clip === undefined ? "" : ` in ${one.clip}`}`;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count <= SHOWN_PER_GROUP) lines.push(formatFinding(one) + (suffix?.(one) ?? ""));
  }
  for (const [key, count] of counts) {
    if (count > SHOWN_PER_GROUP) {
      lines.push(`… ${count - SHOWN_PER_GROUP} more ${key} (--json lists all)`);
    }
  }
  return lines;
}

/**
 * The line that counts a check's findings, with a reminder that a note may
 * describe a deliberate design, and how to say so.
 */
export function countFindings(findings: Finding[]): string {
  if (findings.length === 0) return "no findings";
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const notes = findings.length - errors;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [
    plural(errors, "error"),
    notes === 0
      ? undefined
      : `${plural(notes, "note")} (change what you did not mean; add data-allow="<code>" to a deliberate design)`,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}
