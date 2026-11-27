import { execFile, spawn } from "node:child_process";
import { appendFile, chmod, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { prepareVideos, VIDEO_CACHE } from "../src/media/video.ts";
import { withLock } from "../src/project/lock.ts";
import { colourVideo } from "./media.ts";
import { renderJson } from "./capture.ts";
import { project } from "./reel.ts";

const run = promisify(execFile);

const clip = (src: string, frames: number) => ({
  src,
  file: "scene.html",
  startFrame: 0,
  offset: 0,
  frames: { first: 0, end: frames },
});

describe("video cache", () => {
  test("a source rewritten with the same size and mtime gets new frames", async () => {
    const dir = await project({});
    const [a, b] = [join(dir, "a.mp4"), join(dir, "b.mp4")];
    await colourVideo(a, { frames: 5, size: "16x16", pts: "N/10" });
    await colourVideo(b, { frames: 6, size: "16x16", pts: "N/10" });
    // Same length for both, so only the content differs.
    const [sizeA, sizeB] = [(await stat(a)).size, (await stat(b)).size];
    await appendFile(sizeA < sizeB ? a : b, Buffer.alloc(Math.abs(sizeA - sizeB)));
    const clip0 = clip("clip.mp4", 3);
    const video = { src: "clip.mp4", file: "scene.html" };

    const source = join(dir, "clip.mp4");
    await writeFile(source, await readFile(a));
    // touch -r copies the timestamp to the nanosecond, which JavaScript cannot.
    await run("touch", ["-r", source, join(dir, "stamp")]);
    const first = await prepareVideos(dir, dir, [video], [clip0], 10);
    await writeFile(source, await readFile(b));
    await run("touch", ["-r", join(dir, "stamp"), source]);
    const second = await prepareVideos(dir, dir, [video], [clip0], 10);

    const [now, stamp] = await Promise.all(
      [source, join(dir, "stamp")].map((path) => stat(path, { bigint: true })),
    );
    expect(now!.mtimeNs).toBe(stamp!.mtimeNs);
    expect(second.sources["clip.mp4"]!.dir).not.toBe(first.sources["clip.mp4"]!.dir);
  });

  test("a failing chunk keeps the lock until every other chunk has stopped", async () => {
    const dir = await project({});
    await colourVideo(join(dir, "clip.mp4"), { frames: 120, size: "16x16", pts: "N/30" });
    const video = { src: "clip.mp4", file: "scene.html" };
    await prepareVideos(dir, dir, [video], [clip("clip.mp4", 1)], 30);
    const [hash] = (await readdir(join(dir, VIDEO_CACHE))).filter((name) => name !== "keys");
    const entry = join(dir, VIDEO_CACHE, hash!);
    // The index promises frames past the file's end: the last chunks fail at once, the first decode on.
    const index = JSON.parse(await readFile(join(entry, "index.json"), "utf8"));
    index.pts = Array.from({ length: 400 }, (_, i) => i / 30);
    index.end = 400 / 30;
    await writeFile(join(entry, "index.json"), JSON.stringify(index));

    const result = await prepareVideos(dir, dir, [video], [clip("clip.mp4", 400)], 30);

    expect(result.findings).toEqual([expect.objectContaining({ code: "media_unreadable" })]);
    expect(
      (await readdir(entry)).filter((name) => name.startsWith("tmp-") || name === "lock"),
    ).toEqual([]);
  });

  test("a cache that cannot be written is an error naming the path, not a bad source", async () => {
    const dir = await project({
      "scene.html": `<video src="clip.mp4"></video>`,
      "scene.js": "export default { duration: 0.3, build() {} };",
    });
    await colourVideo(join(dir, "clip.mp4"), { frames: 5, size: "16x16", pts: "N/10" });
    await writeFile(join(dir, ".reel"), "");
    await chmod(join(dir, ".reel"), 0o444);

    const { code, json } = await renderJson(dir, "--workers", "1");

    expect(code).toBe(2);
    expect((json as unknown as { error: string }).error).toContain(join(dir, ".reel"));
  });
});

describe("lock", () => {
  const options = { timeoutMs: 2_000, staleMs: 200, holder: "a test" };

  test("an empty lock file is stale once it is not refreshed", async () => {
    const lock = join(await mkdtemp(join(tmpdir(), "reel-lock-")), "lock");
    await writeFile(lock, "");

    expect(await withLock(lock, options, async () => "ran")).toBe("ran");
  });

  test("a lock naming a live but unrelated process is stale once it is not refreshed", async () => {
    const lock = join(await mkdtemp(join(tmpdir(), "reel-lock-")), "lock");
    await writeFile(lock, JSON.stringify({ host: hostname(), pid: process.ppid, token: "old" }));

    expect(await withLock(lock, options, async () => "ran")).toBe("ran");
  });

  test("a live holder refreshes its lock, and a waiter gives up with an error naming it", async () => {
    const lock = join(await mkdtemp(join(tmpdir(), "reel-lock-")), "lock");
    // A separate process, so its heartbeat runs while this one waits.
    const holder = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { withLock } from ${JSON.stringify(new URL("../src/project/lock.ts", import.meta.url).href)};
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
