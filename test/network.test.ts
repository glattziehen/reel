import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runtimeDir } from "../src/assets.ts";
import { startServer } from "../src/browser/server.ts";
import { locateModule } from "../src/project/config.ts";
import { project, reel } from "./reel.ts";

const noBuild = "export default { duration: 1, build() {} };";

describe("network blocking", () => {
  test("a WebSocket to another host is blocked and reported as network_request_blocked", async () => {
    const dir = await project({
      "scene.html": "<p>socket</p>",
      "scene.js": `export default { duration: 1, build() { new WebSocket("ws://example.com/feed"); } };`,
    });

    const result = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "1",
      "--json",
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "network_request_blocked",
        message: expect.stringContaining("ws://example.com/feed"),
      }),
    ]);
  });

  test("a dedicated worker's fetch to another host is blocked and reported", async () => {
    const dir = await project({
      "worker.js": `fetch("http://example.com/from-worker").catch(() => postMessage("failed"));`,
      "scene.html": "<p>worker</p>",
      "scene.js": `export default { duration: 1, async build() {
        const worker = new Worker(new URL("worker.js", import.meta.url));
        await new Promise((done) => (worker.onmessage = done));
      } };`,
    });

    const result = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "1",
      "--json",
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "network_request_blocked",
        message: expect.stringContaining("http://example.com/from-worker"),
      }),
    ]);
  });

  test("a service worker never gets registered, so it cannot answer requests", async () => {
    const dir = await project({
      "sw.js": "",
      "scene.html": "<p>worker</p>",
      // Playwright's block resolves register() but registers nothing.
      "scene.js": `export default { duration: 1, async build() {
        await navigator.serviceWorker.register("/sw.js");
        const registrations = await navigator.serviceWorker.getRegistrations();
        if (registrations.length > 0) throw new Error("a service worker was registered");
      } };`,
    });

    const result = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "1",
      "--json",
    );

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).findings).toEqual([]);
  });

  test("a dedicated worker's WebSocket never reaches another server and is reported", async () => {
    const reached: string[] = [];
    const other = createServer((request, response) => {
      reached.push(request.url ?? "");
      response.end();
    });
    other.on("upgrade", (request, socket) => {
      reached.push(request.url ?? "");
      socket.destroy();
    });
    await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
    const target = `127.0.0.1:${(other.address() as AddressInfo).port}`;
    const dir = await project({
      "worker.js": `const socket = new WebSocket("ws://${target}/worker-socket");
        socket.onclose = () => postMessage("closed");`,
      "scene.html": "<p>worker</p>",
      // Waits for the socket to close, so the render cannot finish before it tried.
      "scene.js": `export default { duration: 1, async build() {
        const worker = new Worker(new URL("worker.js", import.meta.url));
        await new Promise((done) => (worker.onmessage = done));
      } };`,
    });

    const result = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "1",
      "--json",
    );
    other.close();

    expect(reached).toEqual([]);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "network_request_blocked",
        message: expect.stringContaining(`ws://${target}/worker-socket`),
      }),
    ]);
  });

  test("a blocked module stylesheet reports the blocked request along with the mount error", async () => {
    const dir = await project({
      "scene.html": `<style>@import "https://example.com/theme.css";</style><p>styled</p>`,
      "scene.js": noBuild,
    });

    const result = await reel(
      "render",
      dir,
      "-o",
      join(dir, "out.mp4"),
      "--workers",
      "1",
      "--json",
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "network_request_blocked",
          message: expect.stringContaining("https://example.com/theme.css"),
        }),
      ]),
    );
  });
});

describe("server", () => {
  test("serves project files but not files a symlink points to outside the project", async () => {
    const outside = await mkdtemp(join(tmpdir(), "reel-outside-"));
    await writeFile(join(outside, "secret.txt"), "secret");
    const dir = await project({ "scene.html": "", "scene.js": noBuild, "inside.txt": "inside" });
    await symlink(join(outside, "secret.txt"), join(dir, "leak.txt"));
    const server = await startServer(await locateModule(dir));

    const inside = await fetch(`${server.origin}/inside.txt`);
    const leak = await fetch(`${server.origin}/leak.txt`);
    await server.close();

    expect(inside.status).toBe(200);
    expect(leak.status).toBe(403);
  });

  test("does not serve files a symlink in the runtime bundle points to", async () => {
    const outside = await mkdtemp(join(tmpdir(), "reel-outside-"));
    await writeFile(join(outside, "secret.txt"), "secret");
    await mkdir(runtimeDir, { recursive: true });
    const link = join(runtimeDir, "leak-test.txt");
    await symlink(join(outside, "secret.txt"), link);
    const dir = await project({ "scene.html": "", "scene.js": noBuild });
    const server = await startServer(await locateModule(dir));

    const runtime = await fetch(`${server.origin}/__reel/runtime/runtime.js`);
    const leak = await fetch(`${server.origin}/__reel/runtime/leak-test.txt`);
    await server.close();
    await rm(link);

    expect(runtime.status).toBe(200);
    expect(leak.status).toBe(403);
  });
});
