import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { fixture, probe, reel } from "./reel.ts";

describe("reel init and render on the scaffold", () => {
  let dir: string;
  let project: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "reel-test-"));
    project = join(dir, "p");
  });

  test("init creates the scaffold, and a second run changes nothing", async () => {
    const first = await reel("init", project, "--json");
    const second = await reel("init", project, "--json");

    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toEqual({
      changes: [
        { path: "reel.json", action: "created" },
        { path: "scene.html", action: "created" },
        { path: "scene.js", action: "created" },
        { path: "shared/tokens.css", action: "created" },
      ],
    });
    expect(
      JSON.parse(second.stdout).changes.map((change: { action: string }) => change.action),
    ).toEqual(["unchanged", "unchanged", "unchanged", "unchanged"]);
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

  test("render with --workers 1 and --workers 4 yields the same frame count", async () => {
    const one = join(dir, "one.mp4");
    const four = join(dir, "four.mp4");

    await reel("render", project, "-o", one, "--workers", "1");
    await reel("render", project, "-o", four, "--workers", "4");

    expect((await probe(one)).frames).toBe(90);
    expect((await probe(four)).frames).toBe(90);
  });

  test("render --draft encodes at half resolution", async () => {
    const output = join(dir, "draft.mp4");

    await reel("render", project, "-o", output, "--draft");

    expect(await probe(output)).toEqual({ frames: 90, width: 960, height: 540, fps: "30/1" });
  });

  test("render --range encodes only the frames in [from, to)", async () => {
    const output = join(dir, "range.mp4");

    const result = await reel("render", project, "-o", output, "--range", "1,2", "--json");

    expect(JSON.parse(result.stdout)).toMatchObject({ frames: 30, seconds: 1 });
    expect((await probe(output)).frames).toBe(30);
  });
});

describe("render findings", () => {
  test("a build that throws aborts with runtime_error and exit code 1", async () => {
    const output = join(await mkdtemp(join(tmpdir(), "reel-test-")), "out.mp4");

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
    const output = join(await mkdtemp(join(tmpdir(), "reel-test-")), "out.mp4");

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
