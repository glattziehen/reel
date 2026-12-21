import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startServer } from "../src/browser/server.ts";
import { projectPort } from "../src/cli/commands/preview.ts";
import { startPreview, status, type Preview } from "./preview.ts";
import { fixtureProject, reelIn } from "./reel.ts";

/** Whether the server completes a WebSocket handshake at `path`; it destroys the socket otherwise. */
function upgrades(origin: string, path: string, headers: Record<string, string>): Promise<boolean> {
  return new Promise((done) => {
    const sent = request(`${origin}${path}`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...headers,
      },
    });
    sent.on("upgrade", (_, socket) => {
      socket.destroy();
      done(true);
    });
    sent.on("response", () => done(false));
    sent.on("error", () => done(false));
    sent.end();
  });
}

describe("reel preview: the server", () => {
  let root: string;
  let preview: Preview;

  beforeAll(async () => {
    // As the server names it, symlinks resolved: a comment change must name it.
    root = await realpath(await fixtureProject("preview"));
    preview = await startPreview(root);
  });

  afterAll(async () => {
    await preview?.stop();
  });

  test("serves the viewer on loopback and answers only requests addressed to it", async () => {
    expect(preview.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/__reel\/viewer\/$/);
    const root = await fetch(`${preview.origin}/`, { redirect: "manual" });
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("/__reel/viewer/");
    expect((await fetch(preview.url)).status).toBe(200);
    // A page on another site reaching the port through a rebound DNS name.
    expect(await status(preview.url, { host: "evil.example" })).toBe(403);
    // The live page may load nothing from other hosts.
    const page = await fetch(`${preview.origin}/__reel/page?video=video`);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    // Only the viewer may frame the page, and nothing may frame the viewer.
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    const viewer = await fetch(preview.url);
    expect(viewer.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
  });

  test("lets no other origin read the project, nor open an editor", async () => {
    // Vite answers other origins' reads by default; another port of localhost is another site.
    const read = await fetch(`${preview.origin}/src/video.tsx`, {
      headers: { origin: "http://localhost:1" },
    });
    expect(read.status).toBe(200);
    expect(read.headers.get("access-control-allow-origin")).toBeNull();
    // Vite's editor launcher takes a file from its query and starts a program.
    // Gone from Vite's middleware, in every case of its route, here and in capture.
    const capture = await startServer(await fixtureProject("preview"));
    try {
      for (const origin of [preview.origin, capture.origin]) {
        for (const route of ["/__open-in-editor", "/__OPEN-in-Editor", "/__open-in-editor/"]) {
          const answer = await fetch(`${origin}${route}?file=src/video.tsx`);
          expect(answer.status, `${origin}${route}`).toBe(404);
        }
      }
    } finally {
      await capture.close();
    }
  });

  test("accepts WebSockets and comment changes only from its own origin", async () => {
    const own = { origin: preview.origin };
    const other = { origin: "http://evil.example" };
    expect(await upgrades(preview.origin, "/__reel/socket", own)).toBe(true);
    expect(await upgrades(preview.origin, "/__reel/socket", other)).toBe(false);
    expect(await upgrades(preview.origin, "/__reel/socket", {})).toBe(false);
    // Vite's own socket for hot updates, behind the same check.
    const hmr = { "sec-websocket-protocol": "vite-hmr" };
    expect(await upgrades(preview.origin, "/", { ...hmr, ...other })).toBe(false);
    expect(await upgrades(preview.origin, "/", { ...hmr, ...own, host: "evil.example" })).toBe(
      false,
    );
    const json = { "content-type": "application/json" };
    expect(await status(`${preview.origin}/__reel/comments`, { ...json, ...other }, "POST")).toBe(
      403,
    );
    const malformed = await fetch(`${preview.origin}/__reel/comments`, {
      method: "POST",
      headers: { ...json, ...own },
      body: JSON.stringify({ change: { op: "remove", ids: ["1"] } }),
    });
    expect(malformed.status).toBe(400);
  });

  test("the comments' endpoint reads its body as bytes, up to a megabyte", async () => {
    /** Posts `body` in two chunks split at byte `at`; resolves to the status. */
    const post = (body: Buffer, at: number) =>
      new Promise<number>((done, fail) => {
        const sent = request(
          `${preview.origin}/__reel/comments`,
          {
            method: "POST",
            headers: { "content-type": "application/json", origin: preview.origin },
          },
          (response) => {
            response.resume();
            done(response.statusCode!);
          },
        );
        sent.on("error", fail);
        sent.write(body.subarray(0, at));
        setTimeout(() => sent.end(body.subarray(at)), 20);
      });
    const comment = {
      frame: 0,
      targets: [
        {
          source: "src/video.tsx:1",
          label: "the whole frame",
          text: "",
          box: { x: 0, y: 0, w: 320, h: 180 },
        },
      ],
      note: "café",
    };
    const video = { width: 320, height: 180, fps: 30 };
    const body = Buffer.from(
      JSON.stringify({ change: { op: "add", comment }, name: "video", video, project: root }),
    );
    // Split inside the two bytes of "é".
    expect(await post(body, body.indexOf("é") + 1)).toBe(200);
    expect(await readFile(join(root, ".reel", "comments.md"), "utf8")).toContain("café");
    expect(await post(Buffer.from("null"), 2)).toBe(400);
    // 600,000 two-byte characters: under a million characters, over a megabyte.
    const large = Buffer.from(
      JSON.stringify({ change: { op: "note", id: 1, note: "é".repeat(600_000) }, video }),
    );
    expect(await post(large, 10)).toBe(400);
    // A tab left open on another project, whose preview had this port.
    const other = Buffer.from(
      JSON.stringify({
        change: { op: "add", comment },
        name: "video",
        video,
        project: "/elsewhere",
      }),
    );
    expect(await post(other, 10)).toBe(409);
  });

  test("two previews of one project add comments at once without losing one", async () => {
    const second = await startPreview(root);
    try {
      const target = {
        source: "src/video.tsx:1",
        label: "p",
        text: "",
        box: { x: 0, y: 0, w: 1, h: 1 },
      };
      const add = (origin: string, note: string) =>
        fetch(`${origin}/__reel/comments`, {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify({
            change: { op: "add", comment: { frame: 1, targets: [target], note } },
            name: "video",
            video: { width: 320, height: 180, fps: 30 },
            project: root,
          }),
        });
      const replies = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          add(i % 2 === 0 ? preview.origin : second.origin, `n${i}`),
        ),
      );
      expect(replies.map((reply) => reply.status)).toEqual(Array(6).fill(200));
      const stored = JSON.parse(await readFile(join(root, ".reel", "comments.json"), "utf8")) as {
        comments: { id: number; note: string }[];
      };
      const added = stored.comments.filter((comment) => /^n\d$/.test(comment.note));
      expect(added.map((comment) => comment.note).sort()).toEqual([
        "n0",
        "n1",
        "n2",
        "n3",
        "n4",
        "n5",
      ]);
      expect(new Set(added.map((comment) => comment.id)).size).toBe(6);
    } finally {
      await second.stop();
    }
  });

  test("reel comments refuses a store that is not comments, and a linked .reel", async () => {
    const project = await fixtureProject("preview");
    await mkdir(join(project, ".reel"));
    await writeFile(join(project, ".reel", "comments.json"), "{ not json");
    const refused = await reelIn(project, "comments");
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("is not reel's review comments");
    expect(await readFile(join(project, ".reel", "comments.json"), "utf8")).toBe("{ not json");
    // Well formed, but it would give number 1 twice.
    const comment = { id: 1, frame: 0, targets: [], note: "x" };
    for (const store of [
      "null",
      JSON.stringify({ next: 1, video: { width: 1, height: 1, fps: 1 }, comments: [comment] }),
      JSON.stringify({ next: 0, video: { width: 1, height: 1, fps: 1 }, comments: [] }),
      JSON.stringify({ next: 2, video: { width: 1, height: 1, fps: 1 }, comments: [null] }),
      JSON.stringify({
        next: 3,
        video: { width: 1, height: 1, fps: 1 },
        comments: [comment, comment],
      }),
    ]) {
      await writeFile(join(project, ".reel", "comments.json"), store);
      expect((await reelIn(project, "comments")).code, store).toBe(2);
    }

    const linked = await fixtureProject("preview");
    const elsewhere = await fixtureProject("preview");
    await mkdir(join(elsewhere, ".reel"));
    const theirs = `${JSON.stringify({ next: 2, video: { width: 1, height: 1, fps: 1 }, comments: [] })}\n`;
    await writeFile(join(elsewhere, ".reel", "comments.json"), theirs);
    await symlink(join(elsewhere, ".reel"), join(linked, ".reel"));
    const outside = await reelIn(linked, "comments");
    expect(outside.code).toBe(2);
    expect(outside.stderr).toContain("not a link");
  });

  test("a comment change stands once its JSON is written, though the Markdown cannot be", async () => {
    const project = await realpath(await fixtureProject("preview"));
    await mkdir(join(project, ".reel", "comments.md"), { recursive: true });
    const other = await startPreview(project);
    try {
      const reply = await fetch(`${other.origin}/__reel/comments`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: other.origin },
        body: JSON.stringify({
          change: {
            op: "add",
            comment: { frame: 0, targets: [], note: "kept" },
          },
          name: "video",
          video: { width: 320, height: 180, fps: 30 },
          project,
        }),
      });
      // Not an error: retrying it would add the comment twice.
      expect(reply.status).toBe(200);
      const stored = await readFile(join(project, ".reel", "comments.json"), "utf8");
      expect(stored).toContain('"kept"');
    } finally {
      await other.stop();
    }
  });

  test("--port picks the port, and a signal shuts it down cleanly", async () => {
    const root = await fixtureProject("preview");
    const first = await startPreview(root);
    const port = Number(new URL(first.url).port);
    expect(await first.stop()).toBe(0);
    await expect(fetch(first.url)).rejects.toThrow();
    // The port is free again: a second preview takes it.
    const second = await startPreview(root, "--port", String(port));
    expect(second.url).toBe(first.url);
    // An open viewer holds two WebSockets; they do not keep the process alive.
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(second.url);
      await page.waitForFunction(() =>
        document.querySelector(".time")?.textContent?.includes("/ 79 "),
      );
      expect(await second.stop()).toBe(0);
    } finally {
      await browser.close();
    }
  });
  test("without --port, the port comes from the project's path, below every ephemeral range", () => {
    // The same project, the same port, so an open tab finds a restarted viewer.
    expect(projectPort("/home/a/video")).toBe(projectPort("/home/a/video"));
    const ports = ["/home/a/video", "/home/b/video", "/tmp/x"].map(projectPort);
    expect(new Set(ports).size).toBe(3);
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(24000);
      expect(port).toBeLessThan(32000);
    }
  });

  test("when the project's port is taken, the preview takes another and says so", async () => {
    const root = await realpath(await fixtureProject("preview"));
    const usual = projectPort(root);
    const holder = createNetServer();
    await new Promise<void>((done) => holder.listen(usual, "127.0.0.1", done));
    try {
      const other = await startPreview(root);
      try {
        expect(new URL(other.url).port).not.toBe(String(usual));
        await other.stderr(`port ${usual} is taken`);
      } finally {
        await other.stop();
      }
    } finally {
      await new Promise((done) => holder.close(done));
    }
  });
});
