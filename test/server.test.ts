import { expect, test } from "vitest";
import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startServer } from "../src/browser/server.ts";
import { openSession } from "../src/browser/session.ts";
import { fixtureProject } from "./reel.ts";
import { tempDir } from "./temp.ts";

test("serves the project's files, never one a symlink leads out of it", async () => {
  const root = await fixtureProject("two-clips");
  const outside = join(await tempDir(), "secret.txt");
  await writeFile(outside, "secret");
  await mkdir(join(root, "public"));
  await writeFile(join(root, "public", "data.txt"), "public");
  // Vite's public/ middleware follows symlinks without its own check.
  await symlink(outside, join(root, "public", "leak.txt"));
  await symlink(outside, join(root, "src", "leak.txt"));
  const server = await startServer(root);
  try {
    const status = async (path: string) => (await fetch(`${server.origin}${path}`)).status;

    expect(await status("/data.txt")).toBe(200);
    expect(await status("/leak.txt")).toBe(403);
    expect(await status("/src/leak.txt")).toBe(403);
    expect(await status(`/@fs${outside}`)).toBe(403);
  } finally {
    await server.close();
  }
});

test("two servers on one project at once: the second builds its dependencies apart, and both pages mount", async () => {
  const root = await fixtureProject("two-clips");
  const one = await startServer(root);
  const two = await startServer(root);
  try {
    const cache = join(root, ".reel", "cache");
    // The first holds the project's cache; the second has a directory of its own.
    expect((await readdir(cache)).filter((name) => name.startsWith("vite-own-"))).toHaveLength(1);
    const [a, b] = await Promise.all([
      openSession(one, { scale: 1, video: "video" }),
      openSession(two, { scale: 1, video: "video" }),
    ]);
    expect([a.info.frames, b.info.frames]).toEqual([60, 60]);
    await Promise.all([a.close(), b.close()]);
  } finally {
    await Promise.all([one.close(), two.close()]);
  }
  expect(
    (await readdir(join(root, ".reel", "cache"))).filter((name) => name.startsWith("vite-own-")),
  ).toEqual([]);
});
