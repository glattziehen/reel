// The base side of `reel diff`: the project as a commit had it, exported
// under .reel/cache/rev/<tree>/ and captured there, frames cached on disk so
// a second run captures only the working tree. See plan: Checks, `reel diff`.
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import { reelVersion } from "../assets.ts";
import { withPool } from "../browser/pool.ts";
import { FindingsError } from "../checks/findings.ts";
import { CONFIG_FILE, parseConfig, type ModuleRef } from "../project/config.ts";
import { withLock } from "../project/lock.ts";
import type { Rect } from "../runtime/probe.ts";
import { exportTree, ignoredFiles, listTree, projectTree, type Repo } from "./git.ts";
import type { PageInfo } from "./pair.ts";

/** What the base shows: its page, or why it shows nothing to compare with. */
export type BaseInfo =
  | (PageInfo & { width: number; height: number })
  | { absent: string }
  | { failed: string };

/** One captured base frame and the boxes of its shown mounts' hosts. */
export type BaseFrame = { image: Buffer; hosts: Record<string, Rect> };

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

/**
 * Materialises the project as `commit` has it and makes sure the frames
 * `plan` asks for (given the base's page) are captured. Exported trees are
 * keyed by the project's tree id, so commits that leave the project alone
 * share one; frames are keyed by that tree, the module, the reel and Chromium
 * builds and the ignored files the base borrows. Concurrent runs take turns
 * on one lock per tree; a second run waits, then finds the frames.
 */
export async function prepareBase(
  ref: ModuleRef,
  repo: Repo,
  commit: string,
  workers: number,
  plan: (info: PageInfo & { width: number; height: number }) => number[],
): Promise<Base> {
  const tree = await projectTree(repo, commit);
  const short = commit.slice(0, 12);
  if (tree === undefined) {
    return absent(`the project does not exist at ${short}`);
  }
  const cache = join(ref.projectRoot, REV_CACHE);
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
    if (!existsSync(treeDir)) await materialise(repo, tree, dir, treeDir, short);
    const borrowed = await borrowIgnored(ref.projectRoot, dir, treeDir);
    const key = cacheKey([ref.module, reelVersion, chromium.executablePath(), borrowed]);
    const framesDir = join(dir, "frames", key);
    await mkdir(framesDir, { recursive: true });
    const info = await captureMissing(ref, treeDir, framesDir, short, workers, plan);
    return { framesDir, info };
  });
  return {
    info,
    async frame(n) {
      const [image, hosts] = await Promise.all([
        readFile(join(framesDir, `${n}.png`)),
        readFile(join(framesDir, `${n}.json`), "utf8"),
      ]);
      return { image, hosts: JSON.parse(hosts) as Record<string, Rect> };
    },
  };
}

/**
 * Removes exported trees beyond the `KEEP_TREES` most recently used. A run
 * reads its tree's frames after releasing the tree's lock, so a tree used
 * within the lock timeout stays even when it is not among the newest, and
 * a tree another run holds the lock on is skipped.
 */
async function pruneTrees(cache: string, current: string): Promise<void> {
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
    await withLock(join(cache, name, "lock"), lock, () =>
      rm(join(cache, name), { recursive: true, force: true }),
    ).catch(() => {});
  }
}

function absent(reason: string): Base {
  return {
    info: { absent: reason },
    frame: () => Promise.reject(new Error("the base has no frames")),
  };
}

/**
 * Exports `tree` into `treeDir`, through a temporary directory renamed into
 * place, so a crash never leaves a partial tree. Submodules cannot be
 * exported from one tree, and a Git LFS pointer is not the file it stands
 * for; both stop the command, naming the path.
 */
async function materialise(
  repo: Repo,
  tree: string,
  dir: string,
  treeDir: string,
  short: string,
): Promise<void> {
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
    await exportTree(repo, tree, `${join(temporary, "tree")}/`, join(temporary, "index"));
    for (const entry of entries) {
      if (entry.size > 1024 || entry.mode === "120000") continue;
      const head = await readFile(join(temporary, "tree", entry.path), "latin1");
      if (head.startsWith(LFS_POINTER)) {
        throw new Error(
          `${entry.path} is a Git LFS pointer at ${short}; install git-lfs (\`git lfs install\`) so checkouts carry the file`,
        );
      }
    }
    await writeFile(join(temporary, "tracked.json"), JSON.stringify(entries.map((e) => e.path)));
    await rename(join(temporary, "tracked.json"), join(dir, "tracked.json"));
    await rename(join(temporary, "tree"), treeDir);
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
 * Ignored files (large media kept out of git) have no version at the base,
 * so the base uses the working tree's: each is hard-linked into the base tree
 * (copied where links fail), unless the base tracks a file at that path.
 * Links from an earlier run that are no longer ignored files are removed.
 * Returns a fingerprint of what was borrowed, for the frame cache key.
 */
async function borrowIgnored(projectRoot: string, dir: string, treeDir: string): Promise<string> {
  const tracked = new Set(
    JSON.parse(await readFile(join(dir, "tracked.json"), "utf8")) as string[],
  );
  const ledger = join(dir, "borrowed.json");
  const before = JSON.parse(await readFile(ledger, "utf8").catch(() => "[]")) as string[];
  const ignored = (await ignoredFiles(projectRoot)).filter((path) => !tracked.has(path));
  const keep = new Set(ignored);
  await Promise.all(
    before
      .filter((path) => !keep.has(path))
      .map((path) => rm(join(treeDir, path), { force: true })),
  );
  const fingerprint: string[] = [];
  for (const path of ignored) {
    const source = join(projectRoot, path);
    const target = join(treeDir, path);
    const [from, to] = await Promise.all([
      stat(source).catch(() => undefined),
      stat(target).catch(() => undefined),
    ]);
    if (from === undefined || !from.isFile()) continue;
    fingerprint.push(`${path}\0${from.size}\0${from.mtimeMs}`);
    const same =
      to !== undefined &&
      ((to.ino === from.ino && to.dev === from.dev) ||
        (to.size === from.size && to.mtimeMs === from.mtimeMs));
    if (same) continue;
    await mkdir(dirname(target), { recursive: true });
    await unlink(target).catch(() => {});
    await link(source, target).catch(async () => {
      await copyFile(source, target);
      // A copy keeps the mtime the comparison above looks at.
      await utimes(target, from.atime, from.mtime);
    });
  }
  await writeFile(ledger, JSON.stringify(ignored));
  return fingerprint.sort().join("\n");
}

function cacheKey(parts: string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

/**
 * Captures the base frames `plan` asks for that the cache lacks, writing
 * each image and its host boxes, and returns the base's page. Boots the base
 * only when something is missing. A base that cannot boot is not recorded:
 * the failure may be load, and the next run tries again.
 */
async function captureMissing(
  ref: ModuleRef,
  treeDir: string,
  framesDir: string,
  short: string,
  workers: number,
  plan: (info: PageInfo & { width: number; height: number }) => number[],
): Promise<BaseInfo> {
  const infoFile = join(framesDir, "info.json");
  const missingOf = (page: PageInfo & { width: number; height: number }) =>
    plan(page).filter((n) => !existsSync(join(framesDir, `${n}.png`)));
  const known = await readFile(infoFile, "utf8").catch(() => undefined);
  const cached = known === undefined ? undefined : (JSON.parse(known) as BaseInfo);
  if (cached !== undefined && (!("duration" in cached) || missingOf(cached).length === 0)) {
    return cached;
  }
  const label = ref.module === "" ? "the root module" : `module ${ref.module}`;
  if (!existsSync(join(treeDir, ref.module, "scene.html"))) {
    const info = { absent: `${label} does not exist at ${short}` };
    await writeAtomically(infoFile, JSON.stringify(info));
    return info;
  }
  let config;
  try {
    config = parseConfig(await readFile(join(treeDir, CONFIG_FILE), "utf8"), CONFIG_FILE);
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  }
  const base: ModuleRef = { projectRoot: treeDir, config, module: ref.module };
  // With the page known, no more workers than frames; otherwise booting tells.
  const size =
    cached !== undefined && "duration" in cached
      ? Math.min(workers, missingOf(cached).length)
      : workers;
  try {
    return await withPool(
      base,
      { workers: size, scale: 1, cacheRoot: ref.projectRoot },
      async (pool) => {
        const page = {
          duration: pool.duration,
          fps: pool.fps,
          modules: pool.modules,
          width: config.width,
          height: config.height,
        };
        await pool.map(missingOf(page), async (session, n, signal) => {
          const image = await session.capture(n / pool.fps, signal);
          const hosts = await session.hosts();
          // The image goes last: its presence says the frame is complete.
          await writeAtomically(join(framesDir, `${n}.json`), JSON.stringify(hosts));
          await writeAtomically(join(framesDir, `${n}.png`), image);
        });
        await writeAtomically(infoFile, JSON.stringify(page));
        return page;
      },
    );
  } catch (error) {
    if (!(error instanceof FindingsError)) throw error;
    return { failed: error.findings.map((finding) => finding.message).join("; ") };
  }
}

async function writeAtomically(path: string, data: string | Buffer): Promise<void> {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, data);
  await rename(temporary, path);
}
