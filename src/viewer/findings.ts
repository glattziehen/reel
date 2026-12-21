// The findings the viewer lists: the latest `reel check`'s, and what the
// viewer itself saw (a video that does not boot, a page error, a blocked
// request), each once, at its frames in the video.
import type { Finding } from "../checks/findings.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { FindingsReport } from "./protocol.ts";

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

/**
 * The viewer's own findings, then the check's it does not already list; each
 * once, since a row is keyed by what it says: a page error thrown again is the same row.
 * `clips` are the page's, if it booted: a `--scene` check counts frames from
 * that clip's first frame.
 */
export function listFindings(
  own: Finding[],
  report: FindingsReport | null,
  clips: readonly ClipInfo[] | undefined,
): Listed[] {
  const items: Listed[] = [];
  const keys = new Set<string>();
  for (const finding of own) {
    const key = JSON.stringify(["viewer", finding]);
    if (keys.has(key)) continue;
    keys.add(key);
    items.push({
      key,
      finding,
      source: "viewer",
      ...(finding.frames === undefined ? {} : { at: finding.frames }),
    });
  }
  // A failure the viewer shows is often also the check's; list it once.
  const listed = new Set(items.map((item) => same(item.finding)));
  const scene = report?.scene;
  const offset = scene === undefined ? 0 : clips?.find((clip) => clip.name === scene)?.start;
  for (const finding of report?.findings ?? []) {
    const key = JSON.stringify(["check", finding]);
    if (listed.has(same(finding)) || keys.has(key)) continue;
    keys.add(key);
    const at: [number, number] | undefined =
      finding.frames === undefined || offset === undefined
        ? undefined
        : [finding.frames[0] + offset, finding.frames[1] + offset];
    items.push({
      key,
      finding,
      source: scene === undefined ? "reel check" : `reel check --scene ${scene}`,
      ...(at === undefined ? {} : { at }),
    });
  }
  return items;
}

function same(finding: Finding): string {
  return JSON.stringify([finding.code, finding.file, finding.line, finding.message]);
}

/** Errors first, then by first frame; findings without frames last. */
export function byPriority(items: readonly Listed[]): Listed[] {
  return [...items].sort(
    (a, b) =>
      ORDER[a.finding.severity] - ORDER[b.finding.severity] ||
      (a.at?.[0] ?? Infinity) - (b.at?.[0] ?? Infinity),
  );
}

export function seconds(t: number): string {
  return t.toFixed(2);
}
