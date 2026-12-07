import { execFile, spawn } from "node:child_process";
import { appendFile, chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import type { VideoInfo } from "../src/browser/session.ts";
import { withLock } from "../src/media/lock.ts";
import { prepareVideos, VIDEO_CACHE } from "../src/media/video.ts";
import { colourVideo, decodedFrames, frameColour, nearest, renderJson } from "./media.ts";
import { fixtureProject } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

/** A video of `frames` frames at `fps` that shows `src` from the project's root on all of them. */
const showing = (frames: number, fps: number, src = "clip.mp4"): VideoInfo => ({
  width: 16,
  height: 16,
  fps,
  frames,
  clips: [],
  media: [
    {
      clip: null,
      kind: "video",
      src,
      offset: 0,
      speed: 1,
      hold: false,
      volume: [{ frame: 0, gain: 1 }],
      loop: false,
      audio: false,
    },
  ],
});

const all = (info: VideoInfo) => [{ first: 0, end: info.frames }];

describe("video cache", () => {
  test("a source rewritten with the same size and mtime gets new frames", async () => {
    const dir = await fixtureProject("video");
    const [a, b] = [join(dir, "a.mp4"), join(dir, "b.mp4")];
    await colourVideo(a, { frames: 5, size: "16x16", pts: "N/10" });
    await colourVideo(b, { frames: 6, size: "16x16", pts: "N/10" });
    // Same length for both, so only the content differs.
    const [sizeA, sizeB] = [(await stat(a)).size, (await stat(b)).size];
    await appendFile(sizeA < sizeB ? a : b, Buffer.alloc(Math.abs(sizeA - sizeB)));
    const info = showing(3, 10);

    const source = join(dir, "clip.mp4");
    await writeFile(source, await readFile(a));
    // touch -r copies the timestamp to the nanosecond, which JavaScript cannot.
    await run("touch", ["-r", source, join(dir, "stamp")]);
    const first = await prepareVideos(dir, info, all(info), []);
    await writeFile(source, await readFile(b));
    await run("touch", ["-r", join(dir, "stamp"), source]);
    const second = await prepareVideos(dir, info, all(info), []);

    const [now, stamp] = await Promise.all(
      [source, join(dir, "stamp")].map((path) => stat(path, { bigint: true })),
    );
    expect(now!.mtimeNs).toBe(stamp!.mtimeNs);
    expect(second.sources["clip.mp4"]!.dir).not.toBe(first.sources["clip.mp4"]!.dir);
  });

  test("of two frames with one timestamp, the later one, which the video shows, is cached under its own index", async () => {
    const dir = await fixtureProject("video");
    // Frames 2 and 3 both at 0.2 s; frame 3 shows from 0.2 s on.
    await colourVideo(join(dir, "clip.mkv"), {
      frames: 6,
      size: "16x16",
      pts: "if(gte(N,3),N-1,N)/10",
    });
    const info = showing(5, 10, "clip.mkv");

    const { sources } = await prepareVideos(dir, info, [{ first: 2, end: 3 }], []);

    const hash = sources["clip.mkv"]!.dir.split("/").at(-2)!;
    const { colours } = await decodedFrames(join(dir, VIDEO_CACHE, hash, "3.jpg"), 8, 8);
    expect(nearest(colours[0]!, [frameColour(2), frameColour(3)]).index).toBe(1);
  });

  test("a failing chunk keeps the lock until every other chunk has stopped", async () => {
    const dir = await fixtureProject("video");
    await colourVideo(join(dir, "clip.mp4"), { frames: 120, size: "16x16", pts: "N/30" });
    const one = showing(1, 30);
    await prepareVideos(dir, one, all(one), []);
    const [hash] = (await readdir(join(dir, VIDEO_CACHE))).filter((name) => name !== "keys");
    const entry = join(dir, VIDEO_CACHE, hash!);
    // The index promises frames past the file's end: the last chunks fail at once, the first decode on.
    const index = JSON.parse(await readFile(join(entry, "index.json"), "utf8"));
    index.pts = Array.from({ length: 400 }, (_, i) => i / 30);
    index.end = 400 / 30;
    await writeFile(join(entry, "index.json"), JSON.stringify(index));

    const long = showing(400, 30);
    const result = await prepareVideos(dir, long, all(long), []);

    expect(result.findings).toEqual([expect.objectContaining({ code: "media_unreadable" })]);
    expect(
      (await readdir(entry)).filter((name) => name.startsWith("tmp-") || name === "lock"),
    ).toEqual([]);
  });

  test("a cache that cannot be written is an error naming the path, not a bad source", async () => {
    const dir = await fixtureProject("video");
    await colourVideo(join(dir, "src/vfr.mp4"), { frames: 5, size: "16x16", pts: "N/10" });
    // Vite's own cache works; the video cache cannot be created.
    await mkdir(join(dir, ".reel/cache"), { recursive: true });
    await writeFile(join(dir, ".reel/cache/video"), "");
    await chmod(join(dir, ".reel/cache/video"), 0o444);

    const { code, json } = await renderJson(dir, "--workers", "1");

    expect(code).toBe(2);
    expect((json as unknown as { error: string }).error).toContain(join(dir, ".reel/cache/video"));
  });
});

describe("lock", () => {
  const options = { timeoutMs: 2_000, staleMs: 200, holder: "a test" };

  test("an empty lock file is stale once it is not refreshed", async () => {
    const lock = join(await tempDir("lock"), "lock");
    await writeFile(lock, "");

    expect(await withLock(lock, options, async () => "ran")).toBe("ran");
  });

  test("a lock naming a live but unrelated process is stale once it is not refreshed", async () => {
    const lock = join(await tempDir("lock"), "lock");
    await writeFile(lock, JSON.stringify({ host: hostname(), pid: process.ppid, token: "old" }));

    expect(await withLock(lock, options, async () => "ran")).toBe("ran");
  });

  test("a live holder refreshes its lock, and a waiter gives up with an error naming it", async () => {
    const lock = join(await tempDir("lock"), "lock");
    // A separate process, so its heartbeat runs while this one waits.
    const holder = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { withLock } from ${JSON.stringify(new URL("../src/media/lock.ts", import.meta.url).href)};
         await withLock(${JSON.stringify(lock)}, { timeoutMs: 1000, staleMs: 200, holder: "x" }, async () => {
           console.log("held");
           await new Promise((done) => setTimeout(done, 3000));
         });`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise((done) => holder.stdout.once("data", done));

    await expect(withLock(lock, { ...options, timeoutMs: 800 }, async () => "ran")).rejects.toThrow(
      `${lock} is held by a test`,
    );
    holder.kill();
  });
});
