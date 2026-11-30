// `reel diff`: did an edit change what it meant to change, and nothing else?
// Captures the working tree and a git revision at the same sampled frames
// and sorts every changed pixel into expected (inside an edited clip) or
// unexpected. See plan: Checks, `reel diff`.
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withPool, type Pool } from "../browser/pool.ts";
import {
  finding,
  mergeSamples,
  sortFindings,
  type Finding,
  type Observation,
  type Rect,
} from "../checks/findings.ts";
import { differingCells } from "../checks/png.ts";
import { sampleFrames } from "../checks/sample.ts";
import { Timeline } from "../frames/pick.ts";
import { withLock } from "../media/lock.ts";
import { clipWindows } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { clipBoxes, prepareBase, type BaseFrame, type BaseInfo } from "./base.ts";
import { editsOf, type Edits, type Side } from "./edits.ts";
import { changedFiles, repoOf, resolveCommit } from "./git.ts";
import { clipKey, pairFrames, type PageInfo } from "./pair.ts";

export type DiffOptions = {
  /** Revision to compare with, as git names it. */
  base: string;
  /** Frames of the video to compare instead of the sampling grid. */
  at?: number[];
  workers: number;
};

/** The before/after image of `findings[finding]`, at the sampled `frame` where its change is largest. */
export type DiffImage = { finding: number; frame: number; path: string };

export type DiffResult = {
  findings: Finding[];
  images: DiffImage[];
  sampled: number[];
  /** How many sampled frames differ from the base. */
  changed: number;
  /** The commit compared with; absent without a repository. */
  commit?: string;
};

/** Where `reel diff` writes its images, relative to the project root. */
export const DIFF_DIR = ".reel/diff";

/** Changes are located to squares of this side: fine enough for rects, cheap to classify. */
const CELL = 8;

/** One captured working frame; when it differs from the base, the differing cells and the rendered tree. */
/**
 * One sample: when it differs from the base, both images, the differing
 * cells and the rendered tree. Equal samples keep nothing, so memory grows
 * with the changes, not with the video.
 */
type Shot = { image?: Buffer; old?: BaseFrame; cells?: Cells; probe?: ProbedElement[] };

type Cells = { columns: number; rows: number; changed: Uint8Array };

/** A clip on one side, or the video itself (`clip` absent). */
type Owner = { side: Side; clip?: ClipInfo };

export async function diffProject(root: string, options: DiffOptions): Promise<DiffResult> {
  const repo = await repoOf(root);
  if ("missing" in repo) {
    return {
      findings: [
        finding("diff_needs_git", {
          message: `reel diff compares with a git revision, but ${repo.missing}`,
          fix: "put the project under git (`git init`, then commit it), or look at frames with reel frames",
        }),
      ],
      images: [],
      sampled: [],
      changed: 0,
    };
  }
  const commit = await resolveCommit(repo, options.base);
  if (commit === undefined) {
    throw new Error(
      options.base === "HEAD"
        ? "the repository has no commit yet; commit the project, then run reel diff"
        : `--base ${options.base} names no commit`,
    );
  }
  const changed = await changedFiles(root, commit);
  const short = commit.slice(0, 12);
  const rev = options.base === commit ? short : `${options.base} (${short})`;

  // Sampled once from the booted video: footage is extracted for these frames only.
  const sample = (info: PageInfo) =>
    sampleFrames(
      { first: 0, end: info.frames },
      info.fps,
      [...new Timeline(info).windows.values()],
      options.at === undefined ? {} : { at: options.at },
    );
  const captures = (info: PageInfo) => sample(info).map((n) => ({ first: n, end: n + 1 }));

  // With --at the sample count is known: no more browsers than frames.
  const workers = Math.min(options.workers, options.at?.length ?? Infinity);
  return withPool(root, { workers, scale: 1, captures }, async (pool) => {
    const { info } = pool;
    const work: PageInfo = { fps: info.fps, frames: info.frames, clips: info.clips };
    const frames = sample(work);
    // Another canvas size has no pixel to compare with; every frame is new.
    const comparable = (one: BaseInfo) =>
      "fps" in one && one.width === info.width && one.height === info.height ? one : undefined;
    let edits: Edits | undefined;
    let workEdited = new Map<string, string[]>();
    const base = await prepareBase(root, repo, commit, workers, async (tree) => {
      edits = await editsOf(
        tree === undefined ? { work: root } : { work: root, base: tree },
        changed,
      );
      workEdited = edits.byClip("work", info.clips);
      return (one) =>
        pairFrames(work, comparable(one), frames, (clip) => workEdited.has(clip.id)).filter(
          (n) => n !== undefined,
        );
    });
    const baseInfo = comparable(base.info);
    const baseEdited = edits!.byClip("base", baseInfo?.clips ?? []);
    const pairs = pairFrames(work, baseInfo, frames, (clip) => workEdited.has(clip.id));

    // Compared as captured, so only a changed sample pays for decoding and a probe.
    const items = frames.map((frame, i) => ({ frame, at: pairs[i] }));
    const shots = await pool.map(items, async (session, { frame, at }, signal): Promise<Shot> => {
      const [image, old] = await Promise.all([
        session.capture(frame, signal),
        at === undefined ? undefined : base.frame(at),
      ]);
      const cells =
        old === undefined
          ? everyCell(info.width, info.height)
          : await differingCells(old.image, image, CELL);
      if (cells === undefined) return {};
      return {
        image,
        ...(old === undefined ? {} : { old }),
        cells,
        probe: await session.probe(frame, signal),
      };
    });

    const note =
      baseInfo !== undefined
        ? ""
        : "absent" in base.info
          ? ` (${base.info.absent})`
          : " (the base has another canvas size)";
    const sides = {
      work: { clips: indexed(info.clips), edited: workEdited },
      base: { clips: indexed(baseInfo?.clips ?? []), edited: baseEdited },
    };
    const describe = describer(edits!, sides, rev, note);
    // Per verdict and owner: samples merge into spans, each located and
    // pictured at its sample with the largest change.
    const groups = new Map<string, { owner: Owner; observations: Observation[] }>();
    const counterparts = new Map((baseInfo?.clips ?? []).map((clip) => [clipKey(clip), clip]));
    const baseWindows =
      baseInfo === undefined ? undefined : clipWindows(baseInfo.clips, baseInfo.frames);
    const perSample = shots.map((shot, index) =>
      classify(shot, {
        sides,
        incomparable: baseInfo === undefined,
        edited: changed.length > 0,
        aligned(clip) {
          const frame = frames[index]!;
          const at = pairs[index];
          if (at === undefined || baseWindows === undefined) return false;
          if (clip === undefined) return at === frame;
          const counterpart = counterparts.get(clipKey(clip));
          if (counterpart === undefined) return false;
          const window = baseWindows.get(counterpart.id)!;
          return (
            at - counterpart.start === frame - clip.start && window.first <= at && at < window.end
          );
        },
        width: info.width,
        height: info.height,
      }).map(({ expected, owner, rect }) => {
        const key = `${expected}\0${ownerKey(owner)}`;
        const observation: Observation = {
          ...describe(expected, owner),
          rect,
          frame: frames[index]!,
        };
        const group = groups.get(key) ?? { owner, observations: [] };
        group.observations.push(observation);
        groups.set(key, group);
        return { index, observation };
      }),
    );
    const located = [...groups.entries()].flatMap(([key, { owner, observations }]) =>
      mergeSamples(frames, observations, info.fps).map((one) => {
        let best = { index: -1, rect: one.rect!, size: -1 };
        for (const observation of observations) {
          const frame = observation.frame;
          if (frame < one.frames![0] || frame > one.frames![1]) continue;
          const size = observation.rect!.w * observation.rect!.h;
          if (size > best.size)
            best = { index: frames.indexOf(frame), rect: observation.rect!, size };
        }
        const shot = shots[best.index]!;
        return {
          key,
          best,
          finding: { ...one, ...locate(owner, best.rect, shot.probe ?? [], sides) },
        };
      }),
    );
    located.sort(
      (a, b) =>
        a.finding.frames![0] - b.finding.frames![0] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
    const findings = located.map((one) => one.finding);
    const largest = located.map((one) => one.best);
    const images = await writeImages(root, pool, findings, largest, frames, shots, rev);
    return {
      findings: [...findings, ...sortFindings(pool.findings())],
      images,
      sampled: frames,
      changed: perSample.filter((observations) => observations.length > 0).length,
      commit,
    };
  });
}

type SideClips = {
  clips: Map<string, ClipInfo & { depth: number }>;
  edited: Map<string, string[]>;
};

function indexed(clips: ClipInfo[]): Map<string, ClipInfo & { depth: number }> {
  const byId = new Map<string, ClipInfo & { depth: number }>();
  for (const clip of clips) {
    const parent = clip.parentId === null ? undefined : byId.get(clip.parentId);
    byId.set(clip.id, { ...clip, depth: parent === undefined ? 0 : parent.depth + 1 });
  }
  return byId;
}

function everyCell(width: number, height: number): Cells {
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  return { columns, rows, changed: new Uint8Array(columns * rows).fill(1) };
}

/** What `classify` needs to know about one sample beyond its pixels. */
type Sample = {
  sides: Record<Side, SideClips>;
  /** No base to compare with: every change is expected. */
  incomparable: boolean;
  /** Something changed, so the video itself, outside every clip, is edited. */
  edited: boolean;
  /** Whether the base frame shows `clip` (the video when absent) at the working frame's local frame. */
  aligned(clip: ClipInfo | undefined): boolean;
  width: number;
  height: number;
};

/**
 * Sorts one sample's changed 8 × 8 cells. A cell is expected when an edited
 * clip shown in either tree has a box touching it, or an element of an
 * edited clip in the working frame paints there (elements outside every clip
 * are the video's, edited by any change). Otherwise its owner is the clip
 * of the topmost element painting at its centre, else the deepest working
 * clip whose box holds the centre, else the video; when the base frame does
 * not show that owner at the same local frame (pairing went by another clip
 * on screen), the change cannot be told apart from the shift and is expected
 * too. An expected change belongs to an edited painter's clip, else to the
 * deepest edited box, else to that owner. With no base to compare with,
 * every change is expected. Returns the bounding rect of each group of
 * cells with one verdict and owner.
 */
function classify(shot: Shot, sample: Sample): { expected: boolean; owner: Owner; rect: Rect }[] {
  const { sides } = sample;
  const { cells } = shot;
  if (cells === undefined) return [];
  const boxes = (side: Side, found: Record<string, Rect>) =>
    Object.entries(found).flatMap(([id, rect]) => {
      const clip = sides[side].clips.get(id);
      return clip === undefined ? [] : [{ side, clip, rect }];
    });
  const deepestFirst = (a: { clip: { depth: number } }, b: { clip: { depth: number } }) =>
    b.clip.depth - a.clip.depth;
  const shown = boxes("work", clipBoxes(shot.probe ?? [])).sort(deepestFirst);
  const editedBoxes = [...shown, ...boxes("base", shot.old?.boxes ?? {})]
    .filter((box) => sides[box.side].edited.has(box.clip.id))
    .sort(deepestFirst);
  // Topmost first, so the first that holds a point painted it.
  const painters = (shot.probe ?? [])
    .filter(
      (element) => element.visibility && (element.paints.length > 0 || element.words.length > 0),
    )
    .sort((a, b) => b.z - a.z)
    .map((element) => {
      const clip = element.clipId === undefined ? undefined : sides.work.clips.get(element.clipId);
      const edited = clip === undefined ? sample.edited : sides.work.edited.has(clip.id);
      return { clip, edited, rect: element.visible };
    });
  const editedPainters = painters.filter((painter) => painter.edited);
  const { width, height } = sample;
  const groups = new Map<string, { expected: boolean; owner: Owner; box: number[] }>();
  for (let row = 0; row < cells.rows; row++) {
    for (let column = 0; column < cells.columns; column++) {
      if (cells.changed[row * cells.columns + column] !== 1) continue;
      const x0 = column * CELL;
      const y0 = row * CELL;
      const x1 = Math.min(x0 + CELL, width);
      const y1 = Math.min(y0 + CELL, height);
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const holds = ({ rect }: { rect: Rect }) =>
        cx >= rect.x && cx < rect.x + rect.w && cy >= rect.y && cy < rect.y + rect.h;
      // Touching, not holding the centre: a thin clip or element counts too.
      const touches = ({ rect }: { rect: Rect }) =>
        rect.x < x1 && x0 < rect.x + rect.w && rect.y < y1 && y0 < rect.y + rect.h;
      const editedPainter = editedPainters.find(touches);
      const holder = editedBoxes.find(touches);
      const painter = painters.find(holds);
      const clip = painter !== undefined ? painter.clip : shown.find(holds)?.clip;
      let owner: Owner = clip === undefined ? { side: "work" } : { side: "work", clip };
      if (editedPainter !== undefined) {
        owner =
          editedPainter.clip === undefined
            ? { side: "work" }
            : { side: "work", clip: editedPainter.clip };
      } else if (holder !== undefined) owner = { side: holder.side, clip: holder.clip };
      const expected =
        sample.incomparable ||
        editedPainter !== undefined ||
        holder !== undefined ||
        !sample.aligned(owner.clip);
      const key = `${expected}\0${ownerKey(owner)}`;
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { expected, owner, box: [x0, y0, x1, y1] });
      else {
        const box = group.box;
        box[0] = Math.min(box[0]!, x0);
        box[1] = Math.min(box[1]!, y0);
        box[2] = Math.max(box[2]!, x1);
        box[3] = Math.max(box[3]!, y1);
      }
    }
  }
  return [...groups.values()].map(({ expected, owner, box: [x0, y0, x1, y1] }) => ({
    expected,
    owner,
    rect: { x: x0!, y: y0!, w: x1! - x0!, h: y1! - y0! },
  }));
}

/** Findings merge by this: a named clip is one place on both sides. */
function ownerKey(owner: Owner): string {
  if (owner.clip === undefined) return "video";
  return owner.clip.name === undefined ? `${owner.side}#${owner.clip.id}` : `=${owner.clip.name}`;
}

/** The name of the innermost named clip at or around `clip`. */
function namedClip(clip: ClipInfo | undefined, side: SideClips): string | undefined {
  for (let one = clip; one !== undefined;) {
    if (one.name !== undefined) return one.name;
    one = one.parentId === null ? undefined : side.clips.get(one.parentId);
  }
  return undefined;
}

/** The finding text for a change owned by `owner`. */
function describer(edits: Edits, sides: Record<Side, SideClips>, rev: string, note: string) {
  const editedNames = [
    ...new Set(
      (["work", "base"] as const).flatMap((side) =>
        [...sides[side].edited.keys()].map((id) => {
          const clip = sides[side].clips.get(id)!;
          return clip.name === undefined ? undefined : `"${clip.name}"`;
        }),
      ),
    ),
  ].filter((name) => name !== undefined);
  return (expected: boolean, owner: Owner): Omit<Observation, "frame" | "rect"> => {
    const side = sides[owner.side];
    const clip = namedClip(owner.clip, side);
    const name =
      owner.clip === undefined ? "the video" : clip === undefined ? "a clip" : `clip "${clip}"`;
    const at = clip === undefined ? {} : { clip };
    if (expected) {
      const files =
        owner.clip === undefined
          ? edits.changed
          : (side.edited.get(owner.clip.id) ?? edits.changed);
      return finding("expected_change", {
        ...at,
        message: `${name} differs from ${rev}${note}, as its edited files predict: ${files.join(", ") || "none"}`,
      });
    }
    return finding("unexpected_change", {
      ...at,
      message: `${name} differs from ${rev}${note}, but nothing it shows changed; ${
        editedNames.length === 0 ? "no clip was edited" : `edited: ${editedNames.join(", ")}`
      }`,
      fix: "find what your edit shares with this clip (a stylesheet, asset, component or helper it also uses, or its place in time) and undo that; if the change is intended, say so",
    });
  };
}

/**
 * The JSX line of the owner's element whose visible box best matches the
 * changed rect, by intersection over union, so a changed title names the
 * title rather than the background behind it; else the line of the owner's
 * `<Clip>`.
 */
function locate(
  owner: Owner,
  rect: Rect,
  probe: ProbedElement[],
  sides: Record<Side, SideClips>,
): { file?: string; line?: number } {
  const clips = sides.work.clips;
  const within = (id: string | undefined): boolean => {
    if (owner.clip === undefined) return true;
    for (let one = id === undefined ? undefined : clips.get(id); one !== undefined;) {
      if (one.id === owner.clip.id) return true;
      one = one.parentId === null ? undefined : clips.get(one.parentId);
    }
    return false;
  };
  let best: { source: string; score: number } | undefined;
  if (owner.side === "work") {
    for (const element of probe) {
      if (!element.visibility || !within(element.clipId)) continue;
      const box = element.visible;
      const w = Math.min(box.x + box.w, rect.x + rect.w) - Math.max(box.x, rect.x);
      const h = Math.min(box.y + box.h, rect.y + rect.h) - Math.max(box.y, rect.y);
      if (w <= 0 || h <= 0) continue;
      const overlap = w * h;
      const score = overlap / (box.w * box.h + rect.w * rect.h - overlap);
      // On a tie the later element, inside the earlier: the scene's own box, not its clip's.
      if (best === undefined || score >= best.score) best = { source: element.source, score };
    }
  }
  const match = /^(.*):(\d+)$/.exec(best?.source ?? owner.clip?.source ?? "");
  return match === null ? {} : { file: match[1]!, line: Number(match[2]) };
}

/**
 * One image per finding in `.reel/diff/`: the base frame and the working
 * frame side by side at the sample where the change is largest, its rect
 * outlined. The images are written into a staging directory and published
 * together under a lock, replacing an earlier run's, so two runs never
 * leave a mix of both or delete each other's half-written images: the last
 * to finish wins whole.
 */
async function writeImages(
  root: string,
  pool: Pool,
  findings: Finding[],
  largest: { index: number; rect: Rect }[],
  frames: number[],
  shots: Shot[],
  rev: string,
): Promise<DiffImage[]> {
  const dir = join(root, DIFF_DIR);
  await mkdir(dir, { recursive: true });
  const digits = String(findings.length).length;
  const items = largest.map((sample, index) => ({ ...sample, finding: index }));
  const name = (index: number) => `diff-${String(index + 1).padStart(digits, "0")}.png`;
  const staging = await makeTempDir(".diff-", dir);
  try {
    const { width, height } = pool.info;
    const images = await pool.map(
      items,
      async (session, { index, rect, finding }): Promise<DiffImage> => {
        const frame = frames[index]!;
        const { html, width: sheet } = sideBySide(
          shots[index]!.old?.image,
          shots[index]!.image!,
          rect,
          { width, height },
          [`before: ${rev}`, `after: working tree, f${frame}, ${findings[finding]!.code}`],
        );
        await writeFile(join(staging, name(finding)), await session.screenshotHtml(html, sheet));
        return { finding, frame, path: join(dir, name(finding)) };
      },
    );
    const lock = { timeoutMs: 60_000, holder: "another reel diff of this project" };
    await withLock(join(dir, ".lock"), lock, async () => {
      const old = (await readdir(dir)).filter((file) => /^diff-\d+\.png$/.test(file));
      await Promise.all(old.map((file) => rm(join(dir, file), { force: true })));
      for (const image of images) await rename(join(staging, name(image.finding)), image.path);
    });
    return images;
  } finally {
    await removeTempDir(staging);
  }
}

/** Two panels at most 800 px wide each; the rect is outlined on both. */
function sideBySide(
  before: Buffer | undefined,
  after: Buffer,
  rect: Rect,
  { width, height }: { width: number; height: number },
  labels: [string, string],
): { html: string; width: number } {
  const panel = Math.min(width, 800);
  const scale = panel / width;
  const panelHeight = Math.round(height * scale);
  const outline = `<div style="position:absolute;left:${rect.x * scale - 2}px;top:${rect.y * scale - 2}px;width:${rect.w * scale}px;height:${rect.h * scale}px;border:2px solid #ff2d55"></div>`;
  const picture = (png: Buffer | undefined) =>
    png === undefined
      ? `<div style="width:${panel}px;height:${panelHeight}px;display:grid;place-items:center;background:#333">nothing to compare</div>`
      : `<img src="data:image/png;base64,${png.toString("base64")}" style="display:block;width:${panel}px;height:${panelHeight}px">`;
  const figure = (png: Buffer | undefined, label: string) =>
    `<figure style="margin:0"><figcaption style="height:22px;white-space:nowrap;overflow:hidden">${escapeHtml(label)}</figcaption><div style="position:relative">${picture(png)}${outline}</div></figure>`;
  return {
    html: `<!doctype html><body style="margin:0;padding:10px;background:#111;color:#eee;font:14px sans-serif;display:flex;gap:10px">${figure(before, labels[0])}${figure(after, labels[1])}</body>`,
    width: panel * 2 + 30,
  };
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}
