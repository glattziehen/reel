// `reel diff`: did an edit change what it meant to change, and nothing else?
// Captures the working tree and a git revision at the same sampled times and
// sorts every changed pixel into expected (inside an edited module's window
// and host box) or unexpected. See plan: Checks, `reel diff`.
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
import { paints } from "../checks/determinism.ts";
import { differingCells } from "../checks/png.ts";
import { sampleTimes } from "../checks/sample.ts";
import type { ModuleRef } from "../project/config.ts";
import { withLock } from "../project/lock.ts";
import type { ModuleInfo } from "../runtime/index.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import { snapshotDir } from "../snapshot/snapshot.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { prepareBase, type BaseFrame, type BaseInfo } from "./base.ts";
import { editedModules, isEdited, type Edits } from "./edits.ts";
import { changedFiles, repoOf, resolveCommit } from "./git.ts";
import { pairFrames, type PageInfo } from "./pair.ts";

export type DiffOptions = {
  /** Revision to compare with, as git names it. */
  base: string;
  /** Module-local seconds to compare instead of the sampling grid. */
  at?: number[];
  workers: number;
};

/** The before/after image of `findings[finding]`, at the sample `t` where its change is largest. */
export type DiffImage = { finding: number; t: number; path: string };

export type DiffResult = {
  findings: Finding[];
  images: DiffImage[];
  sampled: number[];
  /** How many sampled times differ from the base. */
  changed: number;
  /** The commit compared with; absent without a repository. */
  commit?: string;
};

/** Changes are located to squares of this side: fine enough for rects, cheap to classify. */
const CELL = 8;

/**
 * One captured working frame and its shown mounts' host boxes; when it
 * differs from the base, the differing cells and the rendered tree.
 */
type Shot = {
  image: Buffer;
  hosts: Record<string, Rect>;
  cells?: Cells;
  probe?: ProbedElement[];
};

/** A mount on either side, with its depth in its tree. */
type Owner = { path: string; depth: number };

export async function diff(ref: ModuleRef, options: DiffOptions): Promise<DiffResult> {
  const repo = await repoOf(ref.projectRoot);
  if ("missing" in repo) {
    return {
      findings: [
        finding("diff_needs_git", {
          message: `reel diff compares with a git revision, but ${repo.missing}`,
          fix: "put the project under git (`git init`, then commit it), or look at frames with reel snapshot",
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
  const changed = await changedFiles(ref.projectRoot, commit);
  const short = commit.slice(0, 12);
  const rev = options.base === commit ? short : `${options.base} (${short})`;

  return withPool(ref, { workers: options.workers, scale: 1 }, async (pool) => {
    const work: PageInfo = { duration: pool.duration, fps: pool.fps, modules: pool.modules };
    const times = sampleTimes(
      pool.duration,
      pool.fps,
      pool.modules,
      options.at === undefined ? {} : { at: options.at },
    );
    const frames = times.map((t) => Math.round(t * pool.fps));
    const edits = await editedModules(
      ref.projectRoot,
      ref.config.shared,
      [...new Set(pool.modules.map((module) => module.path))],
      changed,
    );
    const edited = (module: ModuleInfo) => isEdited(edits, module.path);
    // Another canvas size has no pixel to compare with; every frame is new.
    const comparable = (info: BaseInfo) =>
      "duration" in info && info.width === ref.config.width && info.height === ref.config.height
        ? info
        : undefined;
    const base = await prepareBase(ref, repo, commit, options.workers, (info) =>
      pairFrames(work, comparable(info), frames, edited).filter((n) => n !== undefined),
    );
    if ("failed" in base.info) {
      throw new Error(
        `the base ${rev} does not render with this reel: ${base.info.failed}; pass --base a revision that renders`,
      );
    }
    const baseInfo = comparable(base.info);
    const pairs = pairFrames(work, baseInfo, frames, edited);

    const before = await Promise.all(
      pairs.map((n) => (n === undefined ? undefined : base.frame(n))),
    );
    // Compared as captured, so only a changed sample pays for a probe.
    const samples = times.map((t, i) => ({ t, old: before[i] }));
    const shots = await pool.map(samples, async (session, { t, old }, signal): Promise<Shot> => {
      const image = await session.capture(t, signal);
      const hosts = await session.hosts();
      const cells =
        old === undefined
          ? everyCell(ref.config.width, ref.config.height)
          : await differingCells(old.image, image, CELL);
      if (cells === undefined) return { image, hosts };
      return { image, hosts, cells, probe: await session.probe(t, signal) };
    });
    const sides = { work: owners(work.modules), base: owners(baseInfo?.modules ?? []) };
    const note =
      baseInfo !== undefined
        ? ""
        : "absent" in base.info
          ? ` (${base.info.absent})`
          : " (the base has another canvas size)";
    const describe = describer(edits, rev, note);
    const perSample = shots.map((shot, i) =>
      classify(shot, before[i], sides, edits, ref).map(
        ({ expected, owner, rect }): Observation => ({
          ...describe(expected, owner.path),
          rect,
          t: times[i]!,
        }),
      ),
    );

    const merged = mergeSamples(times, perSample.flat());
    // Each finding is named and pictured at its sample with the largest change.
    const largest = merged.map((one) => {
      let best = { index: -1, rect: one.rect!, size: -1 };
      perSample.forEach((observations, index) => {
        const t = times[index]!;
        if (t < one.time![0] || t > one.time![1]) return;
        for (const observation of observations) {
          if (observation.code !== one.code || observation.file !== one.file) continue;
          const size = observation.rect!.w * observation.rect!.h;
          if (size > best.size) best = { index, rect: observation.rect!, size };
        }
      });
      return best;
    });
    const findings = merged.map((one, i) => {
      const { index, rect } = largest[i]!;
      const path = one.file!.replace(/\/?scene\.html$/, "");
      const selector = selectorFor(path, rect, shots[index]!.probe ?? [], work.modules);
      return selector === undefined ? one : { ...one, selector };
    });
    const images = await writeImages(ref, pool, findings, largest, times, shots, before, rev);
    return {
      findings: [...findings, ...sortFindings(pool.findings())],
      images,
      sampled: times,
      changed: perSample.filter((observations) => observations.length > 0).length,
      commit,
    };
  });
}

/** Each mount of a page by id, with its depth in the tree. */
function owners(modules: ModuleInfo[]): Map<string, Owner> {
  const byId = new Map<string, Owner>();
  for (const module of modules) {
    const parent = module.parentId === null ? undefined : byId.get(module.parentId);
    byId.set(module.id, { path: module.path, depth: parent === undefined ? 0 : parent.depth + 1 });
  }
  return byId;
}

type Cells = { columns: number; rows: number; changed: Uint8Array };

function everyCell(width: number, height: number): Cells {
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  return { columns, rows, changed: new Uint8Array(columns * rows).fill(1) };
}

/**
 * Sorts one sample's changed cells by the point at each cell's centre. It is
 * expected when an edited mount shown in either tree has a host box holding
 * it, or when an edited mount paints it (its topmost painting element in the
 * working frame), which covers content outside its own host. An expected
 * change belongs to the edited painter, else to the deepest edited holder;
 * an unexpected one to the painter, else to the deepest working mount whose
 * box holds it. Returns the bounding rect of each group of cells with one
 * verdict and owner.
 */
function classify(
  shot: Shot,
  old: BaseFrame | undefined,
  sides: { work: Map<string, Owner>; base: Map<string, Owner> },
  edits: Edits,
  ref: ModuleRef,
): { expected: boolean; owner: Owner; rect: Rect }[] {
  const { cells } = shot;
  if (cells === undefined) return [];
  const boxes = (hosts: Record<string, Rect>, side: Map<string, Owner>) =>
    Object.entries(hosts).flatMap(([id, rect]) => {
      const owner = side.get(id);
      return owner === undefined ? [] : [{ owner, rect }];
    });
  const deepestFirst = (a: { owner: Owner }, b: { owner: Owner }) => b.owner.depth - a.owner.depth;
  const shown = boxes(shot.hosts, sides.work).sort(deepestFirst);
  const editedBoxes = [...shown, ...(old === undefined ? [] : boxes(old.hosts, sides.base))]
    .filter((box) => isEdited(edits, box.owner.path))
    .sort(deepestFirst);
  // Topmost first, so the first that holds a point painted it.
  const painters = (shot.probe ?? [])
    .filter((element) => element.visibility && paints(element))
    .sort((a, b) => b.z - a.z)
    .flatMap((element) => {
      const owner = sides.work.get(element.module);
      return owner === undefined ? [] : [{ owner, rect: element.visible }];
    });
  const rendered = shown.at(-1)?.owner;
  const { width, height } = ref.config;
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
      const painter = painters.find(holds)?.owner;
      const holder = editedBoxes.find(holds)?.owner;
      const editedPainter =
        painter !== undefined && isEdited(edits, painter.path) ? painter : undefined;
      const expected = editedPainter !== undefined || holder !== undefined;
      const owner = expected
        ? (editedPainter ?? holder)
        : (painter ?? shown.find(holds)?.owner ?? rendered);
      if (owner === undefined) continue;
      const key = `${expected}\0${owner.path}`;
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

/** The finding text for a change owned by the module at `path`. */
function describer(edits: Edits, rev: string, note: string) {
  const editedNames = [...edits.modules.keys()].map((path) => (path === "" ? "." : path));
  return (expected: boolean, path: string): Omit<Observation, "t" | "rect"> => {
    const name = path === "" ? "the root module" : path;
    const file = path === "" ? "scene.html" : `${path}/scene.html`;
    if (expected) {
      const files =
        edits.everywhere.length > 0 ? edits.everywhere : (edits.modules.get(path) ?? []);
      return finding("expected_change", {
        file,
        message: `${name} differs from ${rev}${note}, as its edited files predict: ${files.join(", ")}`,
      });
    }
    return finding("unexpected_change", {
      file,
      message: `${name} differs from ${rev}${note}, but none of its files changed; ${
        editedNames.length === 0 ? "no module was edited" : `edited: ${editedNames.join(", ")}`
      }`,
      fix: "find what your edit shares with this module (a stylesheet, asset or helper it also uses, or its place in time) and undo that; if the change is intended, say so",
    });
  };
}

/**
 * The element of the module at `path` that best matches the changed rect, by
 * intersection over union with its visible box, so a changed title names the
 * title rather than the background behind it.
 */
function selectorFor(
  path: string,
  rect: Rect,
  probe: ProbedElement[],
  modules: ModuleInfo[],
): string | undefined {
  const mounts = new Set(modules.filter((module) => module.path === path).map((m) => m.id));
  let best: { selector: string; score: number } | undefined;
  for (const element of probe) {
    if (!mounts.has(element.module) || !element.visibility) continue;
    const box = element.visible;
    const w = Math.min(box.x + box.w, rect.x + rect.w) - Math.max(box.x, rect.x);
    const h = Math.min(box.y + box.h, rect.y + rect.h) - Math.max(box.y, rect.y);
    if (w <= 0 || h <= 0) continue;
    const overlap = w * h;
    const score = overlap / (box.w * box.h + rect.w * rect.h - overlap);
    if (best === undefined || score > best.score) best = { selector: element.selector, score };
  }
  return best?.selector;
}

/**
 * One image per finding in the module's snapshot directory: the base frame
 * and the working frame side by side at the sample where the change is
 * largest, its rect outlined. The images are written into a staging
 * directory and published together under a lock, replacing an earlier run's,
 * so two runs on one module never leave a mix of both or delete each other's
 * half-written images: the last to finish wins whole.
 */
async function writeImages(
  ref: ModuleRef,
  pool: Pool,
  findings: Finding[],
  largest: { index: number; rect: Rect }[],
  times: number[],
  shots: Shot[],
  before: (BaseFrame | undefined)[],
  rev: string,
): Promise<DiffImage[]> {
  const dir = snapshotDir(ref);
  await mkdir(dir, { recursive: true });
  const digits = String(findings.length).length;
  const items = largest.map((sample, finding) => ({ ...sample, finding }));
  const name = (finding: number) => `diff-${String(finding + 1).padStart(digits, "0")}.png`;
  const staging = await makeTempDir(".diff-", dir);
  try {
    const images = await pool.map(
      items,
      async (session, { index, rect, finding }): Promise<DiffImage> => {
        const t = times[index]!;
        const { html, width } = sideBySide(before[index]?.image, shots[index]!.image, rect, ref, [
          `before: ${rev}`,
          `after: working tree, t=${Number(t.toFixed(3))}s, ${findings[finding]!.code}`,
        ]);
        await writeFile(join(staging, name(finding)), await session.screenshotHtml(html, width));
        return { finding, t, path: join(dir, name(finding)) };
      },
    );
    const lock = { timeoutMs: 60_000, holder: "another reel diff of this module" };
    await withLock(join(dir, ".diff.lock"), lock, async () => {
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
  ref: ModuleRef,
  labels: [string, string],
): { html: string; width: number } {
  const { width, height } = ref.config;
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
