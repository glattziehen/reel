import { spawn } from "node:child_process";
import { cp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeAll, describe, expect, test } from "vitest";
import { cli, fixture, frameTimes, probe, project, reel, reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

describe("reel init and render on the scaffold", () => {
  let dir: string;
  let project: string;
  /** The scaffold at 320×180, for assertions about frames rather than their size. */
  let small: string;

  beforeAll(async () => {
    dir = await tempDir();
    project = join(dir, "p");
  });

  test("init creates the scaffold", async () => {
    const result = await reel("init", project, "--json");

    expect(result.code).toBe(0);
    small = join(dir, "small");
    await cp(project, small, { recursive: true });
    const config = JSON.parse(await readFile(join(small, "reel.json"), "utf8")) as object;
    await writeFile(
      join(small, "reel.json"),
      JSON.stringify({ ...config, width: 320, height: 180 }),
    );
  });

  test("render writes a 1920x1080 MP4 with one frame per 1/30 s of the 3 s scene", async () => {
    const output = join(dir, "p.mp4");

    const result = await reel("render", project, "-o", output, "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      path: output,
      frames: 90,
      seconds: 3,
      findings: [],
    });
    expect(await probe(output)).toEqual({ frames: 90, width: 1920, height: 1080, fps: "30/1" });
  });

  test("render with 1 and 8 workers places every frame one frame interval after the previous", async () => {
    const one = join(dir, "one.mp4");
    const eight = join(dir, "eight.mp4");

    await reel("render", small, "-o", one, "--workers", "1");
    await reel("render", small, "-o", eight, "--workers", "8");

    const frames = Array.from({ length: 90 }, (_, frame) => frame);
    for (const output of [one, eight]) {
      const { times, duration } = await frameTimes(output);
      expect(times.map((time) => Math.round(time * 30 * 1e6) / 1e6)).toEqual(frames);
      expect(duration).toBe(3);
    }
  });

  test("render --draft encodes at half resolution", async () => {
    const output = join(dir, "draft.mp4");

    await reel("render", small, "-o", output, "--draft", "--workers", "2");

    expect(await probe(output)).toEqual({ frames: 90, width: 160, height: 90, fps: "30/1" });
  });

  test("render --range encodes only the frames in [from, to)", async () => {
    const output = join(dir, "range.mp4");

    const result = await reel(
      "render",
      small,
      "-o",
      output,
      "--range",
      "1,2",
      "--workers",
      "2",
      "--json",
    );

    expect(JSON.parse(result.stdout)).toMatchObject({ frames: 30, seconds: 1 });
    expect((await probe(output)).frames).toBe(30);
  });
});

describe("render findings", () => {
  test("a build that throws aborts with runtime_error and exit code 1", async () => {
    const output = join(await tempDir(), "out.mp4");

    const result = await reel(
      "render",
      fixture("runtime-error"),
      "-o",
      output,
      "--workers",
      "1",
      "--json",
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        severity: "error",
        message: expect.stringContaining("broken build"),
      }),
    ]);
  });

  test("a request outside the project is blocked and reported as network_request_blocked", async () => {
    const output = join(await tempDir(), "out.mp4");

    const result = await reel(
      "render",
      fixture("network-blocked"),
      "-o",
      output,
      "--workers",
      "2",
      "--json",
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "network_request_blocked",
        severity: "error",
        message: expect.stringContaining("https://example.com/logo.png"),
      }),
    ]);
  });
});

describe("cli", () => {
  test("a bad flag value exits with code 2 and a JSON error", async () => {
    const result = await reel("render", fixture("custom-seek"), "--workers", "0", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: '--workers must be an integer >= 1, got "0"',
    });
  });

  test("a directory outside any project exits with code 2", async () => {
    const result = await reel("render", tmpdir());

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("no reel.json found");
  });
});

describe("temporary files", () => {
  test("render leaves none in the temp directory when it succeeds or is interrupted", async () => {
    const temp = await tempDir("tmp");
    const env = { ...process.env, TMPDIR: temp };
    const leftovers = async () => (await readdir(temp)).filter((name) => name.startsWith("reel-"));
    // A minute at 10 fps: far longer than the wait for its first segment.
    const dir = await project({
      "scene.html": "<p>long</p>",
      "scene.js": "export default { duration: 60, build() {} };",
    });

    const render = (output: string, ...more: string[]) => [
      "render",
      dir,
      "-o",
      output,
      "--workers",
      "1",
      ...more,
    ];
    const done = await reelWith({ env }, ...render(join(dir, "a.mp4"), "--range", "0,1"));
    expect(done.code).toBe(0);
    expect(await leftovers()).toEqual([]);

    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      const child = spawn(process.execPath, [cli, ...render(join(dir, "b.mp4"))], {
        env,
        stdio: "ignore",
      });
      const exited = new Promise((resolve) => child.once("exit", resolve));
      // Mid-capture: FFmpeg has opened a segment in the render's work directory.
      for (;;) {
        const [work] = await leftovers();
        if (work !== undefined && (await readdir(join(temp, work)).catch(() => [])).length > 0) {
          break;
        }
        await sleep(20);
      }
      child.kill(signal);
      expect(await exited, signal).toBe(128 + constants.signals[signal]);
      expect(await leftovers(), signal).toEqual([]);
    }
  });
});

describe("render failures", () => {
  test("without FFmpeg on PATH, render exits 2 with a JSON error and leaves no temporary files", async () => {
    const bin = await tempDir("bin");
    await symlink(process.execPath, join(bin, "node"));
    const temp = await tempDir("tmp");
    const output = join(temp, "out.mp4");

    const result = await reelWith(
      { env: { ...process.env, PATH: bin, TMPDIR: temp } },
      "render",
      fixture("custom-seek"),
      "-o",
      output,
      "--workers",
      "2",
      "--json",
    );

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({ error: expect.stringContaining("ffmpeg") });
    expect((await readdir(temp)).filter((name) => name.startsWith("reel-render-"))).toEqual([]);
  });

  test("a server that cannot listen makes render exit 2 with a JSON error", async () => {
    const failListen = `data:text/javascript,${encodeURIComponent(
      `import net from "node:net";
       net.Server.prototype.listen = function () {
         queueMicrotask(() => this.emit("error", Object.assign(new Error("listen EPERM"), { code: "EPERM" })));
         return this;
       };`,
    )}`;

    const result = await reelWith(
      { nodeArgs: ["--import", failListen] },
      "render",
      fixture("custom-seek"),
      "-o",
      join(tmpdir(), "never.mp4"),
      "--json",
    );

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({ error: expect.stringContaining("EPERM") });
  });
});

describe("render edge cases", () => {
  test("a seek that throws stops the sibling worker stuck in its seek within seconds", async () => {
    const dir = await project({
      "scene.html": "<p>stuck</p>",
      // Frame 0 throws; frame 1, on the other worker, never settles.
      "scene.js": `export default { duration: 0.2, build() {
        return { seek(t) { if (t === 0) throw new Error("seek failed at 0"); return new Promise(() => {}); } };
      } };`,
    });
    const started = performance.now();

    const result = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "2",
      "--json",
    );

    expect(performance.now() - started).toBeLessThan(5000);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        message: expect.stringContaining("seek failed at 0"),
      }),
    ]);
  });

  test("a 2x2 project renders as a 2x2 draft", async () => {
    const dir = await project({
      "reel.json": JSON.stringify({ width: 2, height: 2, fps: 10, shared: [] }),
      "scene.html": "<p>tiny</p>",
      "scene.js": "export default { duration: 0.3, build() {} };",
    });
    const output = join(dir, "out.mp4");

    const result = await reel("render", dir, "-o", output, "--draft");

    expect(result.code).toBe(0);
    expect(await probe(output)).toEqual({ frames: 3, width: 2, height: 2, fps: "10/1" });
  });
});
