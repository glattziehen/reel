import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { locateModule } from "../src/project/config.ts";
import { editedModules } from "../src/diff/edits.ts";
import { affected, buildIndex } from "../src/watch/deps.ts";
import type { Batch } from "../src/watch/viewer.ts";
import { fixture, project } from "./reel.ts";
import { alive, childPids, copyFixture, startWatch, type Watching } from "./watch.ts";
import { tempDir } from "./temp.ts";

const isBatch = (module: string, phase: Batch["phase"]) => (line: object) =>
  "phase" in line && (line as Batch).module === module && (line as Batch).phase === phase;

describe("reel watch", () => {
  let dir: string;
  let watching: Watching;

  beforeAll(async () => {
    dir = await copyFixture("viewer");
    watching = await startWatch(dir, "--workers", "2");
    await watching.next(isBatch(".", "pixels"), 0, 60_000);
  });

  afterAll(async () => {
    if (watching.child.exitCode === null) await watching.stop();
  });

  test("prints the viewer's URL first, then the watched module's two batches", () => {
    expect(watching.lines[0]).toEqual({ viewer: watching.url });
    expect(watching.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const pixels = watching.lines.find(isBatch(".", "pixels")) as Batch;
    // The chart's overlapping from() differs over several spans of samples.
    expect([...new Set(pixels.findings.map((finding) => finding.code))]).toEqual([
      "nondeterministic_frame",
    ]);
  });

  test("re-reports the saved module alone, its fast batch within a second", async () => {
    const file = join(dir, "chapters/03-outro/scene.js");
    const source = await readFile(file, "utf8");
    // The best of three saves: on a shared machine one save can measure the
    // neighbours' load. The last restores the file.
    const latencies: number[] = [];
    for (const duration of ["2.5", "2.25", "2"]) {
      const from = watching.lines.length;
      const saved = performance.now();
      await writeFile(file, source.replace("duration: 2", `duration: ${duration}`));
      const fast = await watching.next(isBatch("chapters/03-outro", "fast"), from);
      latencies.push(performance.now() - saved);
      expect(fast).toEqual({ module: "chapters/03-outro", phase: "fast", findings: [] });
      await watching.next(isBatch("chapters/03-outro", "pixels"), from);
      expect(
        watching.lines
          .slice(from)
          .every((line) => "phase" in line && line.module === "chapters/03-outro"),
      ).toBe(true);
    }
    console.log(
      `watch: fast batch ${latencies.map((ms) => ms.toFixed(0)).join(", ")} ms after each save`,
    );
    expect(Math.min(...latencies)).toBeLessThan(1000);
  });

  test("re-checks everything after a shared stylesheet is saved by an atomic rename", async () => {
    const from = watching.lines.length;
    const file = join(dir, "shared/tokens.css");
    await writeFile(`${file}.tmp`, (await readFile(file, "utf8")).replace("#d9480f", "#1971c2"));
    await rename(`${file}.tmp`, file);
    await watching.next(isBatch(".", "fast"), from);
  });

  test("a module directory created after the start is picked up by the parent that names it", async () => {
    const root = join(dir, "scene.html");
    const markup = await readFile(root, "utf8");
    let from = watching.lines.length;
    await writeFile(
      root,
      markup.replace(
        "</reel-sequence>",
        '  <reel-scene src="chapters/04-extra"></reel-scene>\n</reel-sequence>',
      ),
    );
    const missing = (await watching.next(isBatch(".", "fast"), from)) as Batch;
    expect(missing.findings.map((finding) => finding.code)).toEqual(["missing_file"]);
    from = watching.lines.length;
    await mkdir(join(dir, "chapters/04-extra"));
    await writeFile(
      join(dir, "chapters/04-extra/scene.js"),
      "export default { duration: 1, build() {} };",
    );
    // Inside the safe zone, so the layout checks in the fast batch have nothing to say.
    await writeFile(
      join(dir, "chapters/04-extra/scene.html"),
      '<p style="position: absolute; left: 200px; top: 150px; margin: 0">extra</p>',
    );
    const found = (await watching.next(
      (line) => isBatch(".", "fast")(line) && (line as Batch).findings.length === 0,
      from,
    )) as Batch;
    expect(found.findings).toEqual([]);
    await rm(join(dir, "chapters/04-extra"), { recursive: true });
    await writeFile(root, markup);
  });

  test("answers only requests addressed to it, and only its own page may use the socket or render", async () => {
    const { port } = new URL(watching.url);
    const status = (path: string, headers: Record<string, string>, method = "GET") =>
      new Promise<number | "closed">((done) => {
        const call = request({ host: "127.0.0.1", port, path, method, headers }, (response) => {
          response.resume();
          done(response.statusCode ?? 0);
        });
        call.on("upgrade", (response, socket) => {
          socket.destroy();
          done(response.statusCode ?? 0);
        });
        call.on("error", () => done("closed"));
        call.end();
      });
    const upgrade = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13" };
    const key = { "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
    expect(await status("/__reel/viewer/", { host: `127.0.0.1:${port}` })).toBe(200);
    expect(await status("/__reel/viewer/", { host: `localhost:${port}` })).toBe(200);
    // A rebound DNS name reaches the same socket with another Host.
    expect(await status("/__reel/viewer/", { host: `evil.example:${port}` })).toBe(403);
    expect(await status("/scene.html", { host: `evil.example:${port}` })).toBe(403);
    expect(
      await status("/__reel/socket", {
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
        ...upgrade,
        ...key,
      }),
    ).toBe(101);
    expect(
      await status("/__reel/socket", {
        host: `127.0.0.1:${port}`,
        origin: "http://evil.example",
        ...upgrade,
        ...key,
      }),
    ).toBe("closed");
    expect(
      await status(
        "/__reel/render",
        {
          host: `127.0.0.1:${port}`,
          origin: "http://evil.example",
          "content-type": "application/json",
        },
        "POST",
      ),
    ).toBe(403);
    expect(await status("/__reel/page?module=..%2F..", { host: `127.0.0.1:${port}` })).toBe(400);
  });

  test("a deleted and restored module, the watched root included, is checked again", async () => {
    for (const file of ["scene.html", "chapters/03-outro/scene.html"]) {
      const path = join(dir, file);
      let from = watching.lines.length;
      await rename(path, `${path}.away`);
      const gone = (await watching.next(
        (line) => "phase" in line && line.phase === "fast" && line.findings.length > 0,
        from,
      )) as Batch;
      expect(gone.findings.map((finding) => finding.code)).toContain("missing_file");
      // A person restores a file seconds later, after watch has read the tree without it.
      await new Promise((done) => setTimeout(done, 500));
      from = watching.lines.length;
      await rename(`${path}.away`, path);
      // Restoring a chapter re-checks it, or the root that names it once
      // the index has seen it missing; either way a clean batch comes.
      const back = await watching.next(
        (line) =>
          "phase" in line &&
          line.phase === "fast" &&
          (line.module === "." || file.startsWith(`${line.module}/`)) &&
          line.findings.length === 0,
        from,
      );
      expect((back as Batch).findings).toEqual([]);
    }
  });

  test("draft renders: one at a time, never through a link out of the project", async () => {
    const { origin } = new URL(watching.url);
    const post = (module: string) =>
      fetch(`${origin}/__reel/render`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ module }),
      }).then(async (response) => ({ status: response.status, body: await response.json() }));
    // Both requests arrive before either has read its body.
    const [first, second] = await Promise.all([
      post("chapters/03-outro"),
      post("chapters/03-outro"),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect([first.body, second.body].find((body) => body.busy)).toMatchObject({
      error: "a draft is already rendering",
    });

    const outside = await tempDir("outside");
    await rm(join(dir, ".reel/cache/drafts"), { recursive: true, force: true });
    await symlink(outside, join(dir, ".reel/cache/drafts"));
    const linked = await post("chapters/03-outro");
    expect(linked.status).toBe(500);
    expect(linked.body.error).toContain("not a link");
    expect(await readdir(outside)).toEqual([]);
    await rm(join(dir, ".reel/cache/drafts"));
  });

  test("stops when the reader of its output goes away", async () => {
    const otherDir = await copyFixture("viewer");
    const other = await startWatch(otherDir, "--workers", "1");
    try {
      const browsers = await childPids(other.child.pid!);
      const exited = new Promise((done) => other.child.once("exit", (code) => done(code)));
      other.child.stdout!.destroy();
      // The next line it prints finds the pipe closed.
      const file = join(otherDir, "chapters/03-outro/scene.js");
      await writeFile(file, (await readFile(file, "utf8")).replace("duration: 2", "duration: 2.5"));
      // Shut down as on a signal, not crashed by the broken pipe.
      expect(await exited).toBe(0);
      expect(browsers.filter(alive)).toEqual([]);
    } finally {
      if (other.child.exitCode === null) await other.stop();
    }
  });

  test("stops on SIGTERM with no browser left running", async () => {
    const browsers = await childPids(watching.child.pid!);
    expect(browsers.length).toBeGreaterThan(0);
    expect(await watching.stop()).toBe(0);
    expect(browsers.filter(alive)).toEqual([]);
  });
});

describe("the modules a saved file touches", () => {
  test("follow assets, imported helpers, missing modules and shared files", async () => {
    const root = await project({
      "reel.json": JSON.stringify({ width: 320, height: 180, fps: 10, shared: ["shared/a.css"] }),
      "shared/a.css": '@import "b.css";',
      "shared/b.css": "",
      "scene.html":
        '<reel-sequence><reel-scene src="one"></reel-scene><reel-scene src="two"></reel-scene><reel-scene src="later"></reel-scene></reel-sequence>',
      "scene.js": "export default { build() {} };",
      "one/scene.html": '<img src="pic.png"><style>.a { background: url("../lib/bg.png") }</style>',
      "one/scene.js":
        'import { ease } from "../lib/motion.js";\nexport default { duration: 1, build() {} };',
      "two/scene.html": "",
      "two/scene.js":
        'import "../lib/motion.js";\nconst data = new URL("data.json", import.meta.url);\nexport default { duration: 1, build() {} };',
      "lib/motion.js": 'export * from "./curves.js";',
      "lib/curves.js": "",
    });
    const ref = await locateModule(root);
    const index = await buildIndex(root, ref.config, "");
    const touched = (...files: string[]) => affected(index, files);
    expect(index.modules).toEqual(["", "one", "two"]);
    expect(touched("one/pic.png")).toEqual({ reload: false, modules: ["one"] });
    expect(touched("lib/bg.png")).toEqual({ reload: false, modules: ["one"] });
    expect(touched("lib/curves.js")).toEqual({ reload: false, modules: ["one", "two"] });
    expect(touched("two/data.json")).toEqual({ reload: false, modules: ["two"] });
    // A module not written yet: creating it re-mounts the parent that names it.
    expect(touched("later/scene.html")).toEqual({ reload: false, modules: [""] });
    expect(touched("two/.scene.js.swp", "notes.txt")).toEqual({ reload: false, modules: [] });
    expect(touched("shared/b.css")).toEqual({ reload: true });
    expect(touched("reel.json")).toEqual({ reload: true });
  });

  test("are the same for reel diff and reel watch, each with its own fallback", async () => {
    const root = await project({
      "reel.json": JSON.stringify({ width: 320, height: 180, fps: 10, shared: ["shared/a.css"] }),
      "shared/a.css": '@import url("b.css");',
      "shared/b.css": "",
      "scene.html":
        '<reel-sequence><reel-scene src="one"></reel-scene><reel-scene src="two"></reel-scene></reel-sequence>',
      "scene.js": "export default { build() {} };",
      "one/scene.html":
        '<img srcset="small.png 1x, big.png 2x"><svg><image href="../art/icon.svg"></image></svg>',
      "one/scene.js":
        "export default { duration: 1, async build() { await import(`../lib/late.js`); } };",
      "two/scene.html": '<link rel="stylesheet" href="two.css">',
      "two/scene.js":
        'const data = new URL("data.json", import.meta.url);\nexport default { duration: 1, build() {} };',
      "two/two.css": ".a { background: image-set(url(bg.png) 1x); }",
      "lib/late.js": "export const value = 1;",
      "art/icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><image href="glyph.png"/></svg>',
    });
    const ref = await locateModule(root);
    const modules = ["", "one", "two"];
    const index = await buildIndex(root, ref.config, "");
    const cases: [file: string, diff: string[] | "everywhere", watch: string[] | "reload"][] = [
      // A template literal without substitutions is a plain path.
      ["lib/late.js", ["one"], ["one"]],
      ["one/big.png", ["one"], ["one"]],
      ["art/glyph.png", ["one"], ["one"]],
      ["two/data.json", ["two"], ["two"]],
      ["two/bg.png", ["two"], ["two"]],
      ["shared/b.css", "everywhere", "reload"],
      // Nothing references it: diff gives it to the module directory holding
      // it; watch only when it looks like an asset, not an editor's swap file.
      ["two/.scene.js.swp", ["two"], []],
      ["two/notes.txt", ["two"], []],
      ["notes.txt", [], []],
    ];
    for (const [file, diff, watch] of cases) {
      const edits = await editedModules(root, ref.config.shared, modules, [file]);
      expect(
        edits.everywhere.length > 0 ? "everywhere" : [...edits.modules.keys()],
        `diff: ${file}`,
      ).toEqual(diff);
      const touched = affected(index, [file]);
      expect(touched.reload ? "reload" : touched.modules, `watch: ${file}`).toEqual(watch);
    }
  });

  test("of the viewer fixture map each chapter to itself", async () => {
    const ref = await locateModule(fixture("viewer"));
    const index = await buildIndex(ref.projectRoot, ref.config, "");
    expect(affected(index, ["chapters/03-outro/badge.png"])).toEqual({
      reload: false,
      modules: ["chapters/03-outro"],
    });
    expect(affected(index, ["chapters/02-chart/parts/legend/scene.html"])).toEqual({
      reload: false,
      modules: ["chapters/02-chart/parts/legend"],
    });
  });
});
