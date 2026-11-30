// `reel diff`: did an edit change what it meant to change, and nothing else?
// Captures the working tree and a git revision at the same sampled frames
// and sorts every changed pixel into expected (inside an edited clip) or
// unexpected. See plan: Checks, `reel diff`.
import { withPool } from "../browser/pool.ts";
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
import { clipWindows } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { ProbedElement } from "../runtime/probe.ts";
import { prepareBase, type BaseFrame, type BaseInfo } from "./base.ts";
import {
  classify,
  everyCell,
  indexed,
  layoutOf,
  ownerKey,
  CELL,
  type Cells,
  type Owner,
  type SideClips,
} from "./classify.ts";
import { editsOf, type Edits, type Side } from "./edits.ts";
import { changedFiles, repoOf, resolveCommit } from "./git.ts";
import { writeImages, type DiffImage } from "./images.ts";
import { clipKey, pairFrames, type PageInfo } from "./pair.ts";

export type DiffOptions = {
  /** Revision to compare with, as git names it. */
  base: string;
  /** Frames of the video to compare instead of the sampling grid. */
  at?: number[];
  workers: number;
};

export type DiffResult = {
  findings: Finding[];
  images: DiffImage[];
  sampled: number[];
  /** How many sampled frames differ from the base. */
  changed: number;
  /** The commit compared with; absent without a repository. */
  commit?: string;
};

/**
 * One sample: when it differs from the base, both images, the differing
 * cells and the rendered tree. Equal samples keep nothing, so memory grows
 * with the changes, not with the video.
 */
type Shot = { image?: Buffer; old?: BaseFrame; cells?: Cells; probe?: ProbedElement[] };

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
  const workers = Math.min(options.workers, new Set(options.at ?? []).size || Infinity);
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

    // A changed length or fps reaches every clip that reads useReel():
    // nothing can be told apart then.
    const retimed =
      baseInfo !== undefined && (baseInfo.frames !== info.frames || baseInfo.fps !== info.fps);
    const note =
      baseInfo === undefined
        ? "absent" in base.info
          ? ` (${base.info.absent})`
          : " (the base has another canvas size)"
        : retimed
          ? ` (the video's length or fps changed, which every clip can read)`
          : "";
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
    const perSample = shots.map((shot, index) => {
      if (shot.cells === undefined) return [];
      return classify(shot.cells, layoutOf(shot.probe ?? []), shot.old?.layout, {
        sides,
        incomparable: baseInfo === undefined || retimed,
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
      });
    });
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
    const images = await writeImages(
      root,
      pool,
      located.map(({ best, finding: one }) => ({
        code: one.code,
        frame: frames[best.index]!,
        rect: best.rect,
        before: shots[best.index]!.old?.image,
        after: shots[best.index]!.image!,
      })),
      rev,
    );
    // Frames the working tree no longer has are never sampled; say so.
    const gone =
      // Also when the canvas size changed and nothing else compares.
      "frames" in base.info && base.info.frames > info.frames
        ? [
            finding("expected_change", {
              frames: [info.frames, base.info.frames - 1],
              message: `the video is ${base.info.frames - info.frames} frames shorter than at ${rev}: frames ${info.frames}–${base.info.frames - 1} are gone`,
            }),
          ]
        : [];
    return {
      findings: [...findings, ...gone, ...sortFindings(pool.findings())],
      images,
      sampled: frames,
      changed: perSample.filter((observations) => observations.length > 0).length,
      commit,
    };
  });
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
