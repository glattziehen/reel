// The base side of `reel diff`: the project as a commit had it, exported
// under .reel/cache/rev/<tree>/ and captured there, frames cached on disk so
// a second run captures only the working tree. See plan: Checks, `reel diff`.
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { chromium } from "playwright";
import { packageRoot } from "../assets.ts";
import { withPool } from "../browser/pool.ts";
import type { VideoInfo } from "../browser/session.ts";
import { FindingsError } from "../checks/findings.ts";
import { withLock } from "../media/lock.ts";
import { VIDEO_FILE } from "../project/config.ts";
import { layoutOf, type Layout } from "./classify.ts";
import { exportTree, ignoredFiles, listTree, projectTree, type Repo } from "./git.ts";
import type { PageInfo } from "./pair.ts";

/** What the base shows: its page, or why it shows nothing to compare with. */
export type BaseInfo = (PageInfo & { width: number; height: number }) | { absent: string };

/** One captured base frame and what it shows. */
export type BaseFrame = { image: Buffer; layout: Layout };

export type Base = {
  info: BaseInfo;
  /** Reads a frame `plan` asked for from the cache. */
  frame(n: number): Promise<BaseFrame>;
};

/** The cache directory of exported trees, relative to the project root. */
const REV_CACHE = ".reel/cache/rev";

/** A base capture of a long video takes minutes; waiting longer means something is wrong. */
const LOCK_TIMEOUT_MS = 10 * 60_000;

/** Exported trees kept, the one in use included: the most recently used. */
const KEEP_TREES = 3;

/** The file in a tree's cache directory whose mtime is its last use. */
const USED = "used";

/** A Git LFS pointer file starts with this line; real content does not. */
const LFS_POINTER = "version https://git-lfs.github.com/spec/";

/** npm writes this on every install: its mtime says the dependencies changed. */
const INSTALLED = "node_modules/.package-lock.json";

/** Which base frames to compare with, given the base's page. */
export type Plan = (info: BaseInfo) => number[];

/**
 * Materialises the project as `commit` has it and makes sure the frames
 * `plan` asks for are captured; `prepare` makes the plan once the base tree
 * is on disk (or known to be absent).
 * Exported trees are keyed by the project's tree id, so commits that leave
 * the project alone share one; frames are keyed by that tree, the reel and
 * Chromium builds and what the base borrows from the working tree.
 * Concurrent runs take turns on one lock per tree; a second run waits, then
 * finds the frames.
 */
export async function prepareBase(
  root: string,
  repo: Repo,
  commit: string,
  workers: number,
  prepare: (tree: string | undefined) => Promise<Plan>,
): Promise<Base> {
  const tree = await projectTree(repo, commit);
  const short = commit.slice(0, 12);
  if (tree === undefined) {
    const info = { absent: `the project does not exist at ${short}` };
    await prepare(undefined);
    return { info, frame: () => Promise.reject(new Error("the base has no frames")) };
  }
  const cache = join(root, REV_CACHE);
  const dir = join(cache, tree);
  const treeDir = join(dir, "tree");
  await mkdir(dir, { recursive: true });
  // Its own file's mtime records the last use: the directory's changes with
  // every lock taken in it, also by another run's pruning.
  await writeFile(join(dir, USED), "");
  await pruneTrees(cache, tree);
  const lock = { timeoutMs: LOCK_TIMEOUT_MS, holder: "another reel diff on this base" };
  const { framesDir, info } = await withLock(join(dir, "lock"), lock, async () => {
    await removeTemporary(dir);
    if (!existsSync(treeDir)) await materialise(repo, commit, tree, dir, treeDir);
    const borrowed = await borrow(root, dir, treeDir);
    const key = cacheKey([await reelBuild(), chromium.executablePath(), borrowed]);
    const framesDir = join(dir, "frames", key);
    await mkdir(framesDir, { recursive: true });
    await pruneFrames(join(dir, "frames"), key);
    const plan = await prepare(treeDir);
    const info = await captureMissing(root, treeDir, framesDir, short, workers, plan);
    return { framesDir, info };
  });
  return {
    info,
    async frame(n) {
      const [image, layout] = await Promise.all([
        readFile(join(framesDir, `${n}.png`)),
        readFile(join(framesDir, `${n}.json`), "utf8"),
      ]);
      return { image, layout: JSON.parse(layout) as Layout };
    },
  };
}

/**
 * Removes exported trees beyond the `KEEP_TREES` most recently used. A run
 * reads its tree's frames after releasing the tree's lock, so a tree used
 * within the lock timeout stays even when it is not among the newest, and
 * a tree another run holds the lock on is skipped.
 *
 * A tree is moved under its lock into `removed`, which no run lists for
 * trees, and removed there. Removed in place, or moved aside within `cache`,
 * a second run's attempt at a lock in it dropped a file into the directory
 * being removed, and the removal failed (seen with two runs at once).
 * Entries are named by the time they were moved; one a crash left is
 * removed once older than the lock timeout, when no run is still at it.
 */
async function pruneTrees(cache: string, current: string): Promise<void> {
  const removed = `${cache}${REMOVED}`;
  await mkdir(removed, { recursive: true });
  for (const name of await readdir(removed)) {
    if (Date.now() - Number(name.split("-")[0]) > LOCK_TIMEOUT_MS) {
      await rm(join(removed, name), { recursive: true, force: true });
    }
  }
  const names = (await readdir(cache)).filter((name) => name !== current);
  const trees = await Promise.all(
    names.map(async (name) => {
      const info = await stat(join(cache, name, USED)).catch(() => undefined);
      return { name, used: info?.mtimeMs ?? 0 };
    }),
  );
  const old = trees
    .sort((a, b) => b.used - a.used)
    .slice(KEEP_TREES - 1)
    .filter((tree) => Date.now() - tree.used > LOCK_TIMEOUT_MS);
  for (const { name } of old) {
    const lock = { timeoutMs: 0, holder: "another reel diff on this base" };
    const aside = join(removed, `${Date.now()}-${randomBytes(6).toString("hex")}`);
    const moved = await withLock(join(cache, name, "lock"), lock, async () => {
      await rename(join(cache, name), aside);
      return true;
    }).catch(() => false);
    if (moved) await rm(aside, { recursive: true, force: true });
  }
}

/** Beside the tree cache (`.reel/cache/rev-removed`): trees being removed. */
const REMOVED = "-removed";

/**
 * Exports `tree` into `treeDir`, through a temporary directory renamed into
 * place, so a crash never leaves a partial tree. Submodules cannot be
 * exported from one tree, and a Git LFS pointer is not the file it stands
 * for; both stop the command, naming the path.
 */
async function materialise(
  repo: Repo,
  commit: string,
  tree: string,
  dir: string,
  treeDir: string,
): Promise<void> {
  const short = commit.slice(0, 12);
  const entries = await listTree(repo, tree);
  const submodule = entries.find((entry) => entry.mode === "160000");
  if (submodule !== undefined) {
    throw new Error(
      `${submodule.path} is a git submodule at ${short}; reel diff cannot export submodules`,
    );
  }
  const temporary = join(dir, `tmp-${randomBytes(6).toString("hex")}`);
  try {
    await mkdir(temporary);
    const exported = await exportTree(
      repo,
      commit,
      tree,
      `${join(temporary, "out")}/`,
      join(temporary, "index"),
    );
    for (const entry of entries) {
      if (entry.size > 1024 || entry.mode === "120000") continue;
      // The first bytes only: a checkout filter may have made the file large.
      const head = await readHead(join(exported, entry.path), LFS_POINTER.length);
      if (head.startsWith(LFS_POINTER)) {
        throw new Error(
          `${entry.path} is a Git LFS pointer at ${short}; install git-lfs (\`git lfs install\`) so checkouts carry the file`,
        );
      }
    }
    await rename(exported, treeDir);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function removeTemporary(dir: string): Promise<void> {
  const names = await readdir(dir);
  await Promise.all(
    names
      .filter((name) => name.startsWith("tmp-"))
      .map((name) => rm(join(dir, name), { recursive: true, force: true })),
  );
}

/**
 * What git does not hold the base takes from the working tree: the
 * dependencies (`node_modules/`, one symlink, where an install takes a
 * second or more and the network) and ignored files such as large media,
 * which have no version at the base. Each ignored file, also inside an
 * ignored directory, is hard-linked (copied where links fail), unless the
 * base has something at that path. Entries an earlier run borrowed that are no
 * longer ignored are removed. Returns a fingerprint of what was borrowed,
 * for the frame cache key.
 */
async function borrow(root: string, dir: string, treeDir: string): Promise<string> {
  const ledger = join(dir, "borrowed.json");
  const before = JSON.parse(await readFile(ledger, "utf8").catch(() => "[]")) as string[];
  // Files one by one, even in an ignored directory: the server finds media
  // only inside the project, after symlinks.
  const wanted = (
    await Promise.all(
      (await ignoredFiles(root)).map(async (path) => {
        if (!path.endsWith("/")) return [path];
        const entries = await readdir(join(root, path), { recursive: true, withFileTypes: true });
        return entries
          .filter((entry) => entry.isFile())
          .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"));
      }),
    )
  ).flat();
  if (existsSync(join(root, "node_modules"))) wanted.push("node_modules");
  const keep = new Set(wanted);
  await Promise.all(
    before
      .filter((path) => !keep.has(path))
      .map((path) => rm(join(treeDir, path), { recursive: true, force: true })),
  );
  const mine = new Set(before);
  const borrowed: string[] = [];
  const fingerprint: string[] = [];
  for (const path of keep) {
    const source = join(root, path);
    const target = join(treeDir, path);
    const [from, to] = await Promise.all([
      stat(source).catch(() => undefined),
      lstat(target).catch(() => undefined),
    ]);
    if (from === undefined) continue;
    // The base's own file or directory there wins.
    if (to !== undefined && !mine.has(path)) continue;
    borrowed.push(path);
    if (path === "node_modules") {
      // npm rewrites this on every install; statting every installed file
      // would cost more than the capture it saves.
      const installed = await stat(join(root, INSTALLED)).catch(() => undefined);
      fingerprint.push(`${path}/\0${installed?.mtimeMs ?? 0}`);
      if (to === undefined) {
        await mkdir(dirname(target), { recursive: true });
        await symlink(source, target, "dir");
      }
      continue;
    }
    fingerprint.push(`${path}\0${from.size}\0${from.mtimeMs}`);
    const same =
      to !== undefined &&
      ((to.ino === from.ino && to.dev === from.dev) ||
        (to.size === from.size && to.mtimeMs === from.mtimeMs));
    if (same) continue;
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { force: true });
    await link(source, target).catch(async () => {
      await copyFile(source, target);
      // A copy keeps the mtime the comparison above looks at.
      await utimes(target, from.atime, from.mtime);
    });
  }
  await writeFile(ledger, JSON.stringify(borrowed));
  return fingerprint.sort().join("\n");
}

/** The running reel: its version and when its page runtime was built, so a rebuild recaptures. */
async function reelBuild(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as {
    version: string;
  };
  const runtime = await stat(join(packageRoot, "dist/lib/runtime.js")).catch(() => undefined);
  return `${manifest.version}\0${runtime?.mtimeMs ?? 0}`;
}

function cacheKey(parts: string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

/**
 * Captures the base frames `plan` asks for that the cache lacks, writing
 * each image and its clips' boxes, and returns the base's page. Boots the
 * base only when something is missing. A base that cannot boot stops the
 * command and is not recorded: the failure may be load, and the next run
 * tries again.
 */
async function captureMissing(
  root: string,
  treeDir: string,
  framesDir: string,
  short: string,
  workers: number,
  plan: Plan,
): Promise<BaseInfo> {
  const infoFile = join(framesDir, "info.json");
  // Once each: two working frames may pair with one base frame.
  const missingOf = (info: BaseInfo) =>
    [...new Set(plan(info))].filter((n) => !existsSync(join(framesDir, `${n}.png`)));
  const known = await readFile(infoFile, "utf8").catch(() => undefined);
  const cached = known === undefined ? undefined : (JSON.parse(known) as BaseInfo);
  if (cached !== undefined && missingOf(cached).length === 0) return cached;
  if (!existsSync(join(treeDir, VIDEO_FILE))) {
    const info = { absent: `${VIDEO_FILE} does not exist at ${short}` };
    await writeAtomically(infoFile, JSON.stringify(info));
    return info;
  }
  const pageOf = ({ width, height, fps, frames, clips }: VideoInfo): BaseInfo => ({
    width,
    height,
    fps,
    frames,
    clips,
  });
  // With the page known, no more workers than frames; otherwise booting tells.
  const size = cached === undefined ? workers : Math.min(workers, missingOf(cached).length);
  try {
    return await withPool(
      treeDir,
      {
        workers: size,
        scale: 1,
        cacheRoot: root,
        // Footage is extracted for the frames captured here only.
        captures: (info) => missingOf(pageOf(info)).map((n) => ({ first: n, end: n + 1 })),
      },
      async (pool) => {
        const page = pageOf(pool.info);
        const missing = missingOf(page);
        await pool
          .map(missing, async (session, n, signal) => {
            const image = await session.capture(n, signal);
            const layout = layoutOf(await session.probe(n, signal));
            // Staged: the image counts as complete only once the whole batch
            // has shown no error.
            await writeAtomically(join(framesDir, `${n}.json`), JSON.stringify(layout));
            await writeAtomically(join(framesDir, `${n}${STAGED}`), image);
          })
          .catch(async (error: unknown) => {
            await unstage(framesDir, missing);
            throw error;
          });
        // A base that shows an error (footage it cannot find) is not what
        // the commit renders; comparing with it would blame the working tree.
        const errors = pool.findings().filter((one) => one.severity === "error");
        if (errors.length > 0) {
          await unstage(framesDir, missing);
          throw new FindingsError(errors);
        }
        for (const n of missing) {
          await rename(join(framesDir, `${n}${STAGED}`), join(framesDir, `${n}.png`));
        }
        await writeAtomically(infoFile, JSON.stringify(page));
        return page;
      },
    );
  } catch (error) {
    if (!(error instanceof FindingsError)) throw error;
    throw new Error(
      `the base ${short} does not render with this reel: ${error.findings.map((one) => one.message).join("; ")}; pass --base a revision that renders`,
    );
  }
}

/** A captured base image before its batch passed: not yet a cached frame. */
const STAGED = ".png.staged";

async function unstage(framesDir: string, frames: number[]): Promise<void> {
  await Promise.all(frames.map((n) => rm(join(framesDir, `${n}${STAGED}`), { force: true })));
}

/** The first `length` bytes of a file, as Latin-1. */
async function readHead(path: string, length: number): Promise<string> {
  const handle = await open(path, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, 0);
    return buffer.toString("latin1", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Removes frame sets of other cache keys (an earlier build, other borrowed
 * files) not used within the lock timeout, so one base keeps one set, not
 * one per edit of an ignored asset. A run reads its frames after releasing
 * the lock, so a recently used set stays.
 */
async function pruneFrames(dir: string, current: string): Promise<void> {
  const now = new Date();
  await utimes(join(dir, current), now, now);
  for (const name of await readdir(dir)) {
    if (name === current) continue;
    const info = await stat(join(dir, name)).catch(() => undefined);
    if (info !== undefined && Date.now() - info.mtimeMs > LOCK_TIMEOUT_MS) {
      await rm(join(dir, name), { recursive: true, force: true });
    }
  }
}

async function writeAtomically(path: string, data: string | Buffer): Promise<void> {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, data);
  await rename(temporary, path);
}
