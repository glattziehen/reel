import { readdir, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { lintModule } from "../src/checks/lint/index.ts";
import { locateModule } from "../src/project/config.ts";
import { initProject } from "../src/project/init.ts";
import { fixture, project, reel } from "./reel.ts";
import { tempDir } from "./temp.ts";

const lint = async (dir: string): Promise<Finding[]> => lintModule(await locateModule(dir));

/** Every `file:line` whose line carries an `expect` comment: where the bad fixture must be flagged. */
async function expectedLines(dir: string): Promise<string[]> {
  const lines: string[] = [];
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(html|js|css)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
  for (const file of files) {
    const text = await readFile(join(dir, file), "utf8");
    text.split("\n").forEach((line, index) => {
      if (/(\/\/|\/\*|<!--) expect\b/.test(line)) lines.push(`${file}:${index + 1}`);
    });
  }
  return lines.sort();
}

const codes = (await readdir(fixture("lint"))).sort();

describe("lint fixtures", () => {
  test("cover every lint code in the catalog", () => {
    expect(codes).toEqual([
      "bare_import",
      "css_transition",
      "external_url",
      "font_not_declared",
      "gsap_loaded_by_module",
      "host_animation",
      "inline_event_handler",
      "layout_property_tween",
      "media_playback_call",
      "missing_file",
      "module_cycle",
      "module_markup_invalid",
      "nondeterministic_api",
      "scene_export_invalid",
      "timer_or_raf",
    ]);
  });

  test.each(codes)(
    "%s: the bad fixture yields only that code, on every marked line",
    async (code) => {
      const dir = fixture(`lint/${code}/bad`);

      const findings = await lint(dir);

      expect(findings.map((one) => one.code)).toEqual(findings.map(() => code));
      const lines = [...new Set(findings.map((one) => `${one.file}:${one.line}`))].sort();
      expect(lines).toEqual(await expectedLines(dir));
      for (const one of findings) {
        expect(one.message).not.toBe("");
        expect(one.fix).toBeTruthy();
        expect(one.time).toBeUndefined();
      }
    },
  );

  test.each(codes)("%s: the clean counterpart yields nothing", async (code) => {
    expect(await lint(fixture(`lint/${code}/clean`))).toEqual([]);
  });
});

describe("findings", () => {
  const allowed = [
    "code",
    "severity",
    "time",
    "file",
    "line",
    "selector",
    "rect",
    "message",
    "fix",
  ];

  test.each(codes)("from the %s fixtures match the Finding schema exactly", async (code) => {
    for (const side of ["bad", "clean"]) {
      const findings = await lint(fixture(`lint/${code}/${side}`));
      expect(JSON.parse(JSON.stringify(findings))).toEqual(findings);
      for (const one of findings) {
        expect(Object.keys(one).filter((key) => !allowed.includes(key))).toEqual([]);
        expect(typeof one.code).toBe("string");
        expect(["error", "warning", "info"]).toContain(one.severity);
        expect(typeof one.message).toBe("string");
        if (one.file !== undefined) expect(typeof one.file).toBe("string");
        if (one.line !== undefined) expect(Number.isInteger(one.line)).toBe(true);
        if (one.fix !== undefined) expect(typeof one.fix).toBe("string");
      }
    }
  });
});

describe("reel lint", () => {
  test("a scene.js symlinked outside the project is reported", async () => {
    const outside = await project({ "scene.js": "export default { duration: 1, build() {} };" });
    const dir = await project({ "scene.html": "<p>hello</p>" });
    await symlink(join(outside, "scene.js"), join(dir, "scene.js"));

    expect(await lint(dir)).toEqual([
      expect.objectContaining({ code: "module_markup_invalid", file: "scene.js" }),
    ]);
  });

  test("a style attribute's finding is on the line of its declaration, with CRLF line ends", async () => {
    const dir = await project({
      "scene.html":
        '<p\r\n  class="a"\r\n  style="\r\n    color: red;\r\n    transition: color 1s;\r\n  ">hello</p>\r\n',
      "scene.js": "export default { duration: 1, build() {} };",
    });

    expect(await lint(dir)).toEqual([expect.objectContaining({ code: "css_transition", line: 5 })]);
  });

  test("the Math.random fix says to draw values once in build", async () => {
    const dir = await project({
      "scene.html": "<p>hello</p>",
      "scene.js": "export default { duration: 1, build() { return Math.random(); } };",
    });

    const [one] = await lint(dir);

    expect(one!.fix).toMatch(/once in build with ctx\.random\(\)/);
  });

  test("prints findings as JSON and exits 1 on an error", async () => {
    const result = await reel("lint", fixture("lint/timer_or_raf/bad"), "--json");

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).findings).toEqual([
      expect.objectContaining({
        code: "timer_or_raf",
        severity: "error",
        file: "scene.js",
        line: 1,
      }),
      expect.objectContaining({ code: "timer_or_raf", line: 6 }),
      expect.objectContaining({ code: "timer_or_raf", line: 11 }),
    ]);
  });

  test("exits 0 on warnings only", async () => {
    const result = await reel("lint", fixture("lint/host_animation/bad"), "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).findings).toHaveLength(3);
  });

  test("lints only the module it is given and its children", async () => {
    const result = await reel("lint", fixture("lint/font_not_declared/bad/chapters/a"), "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ findings: [] });
  });

  test("a script that does not parse is the runtime error loading it would raise", async () => {
    const dir = await project({
      "scene.html": "<p>hello</p>",
      "scene.js": "export default {\n  duration: 1,\n  build( {}\n};\n",
    });

    expect(await lint(dir)).toEqual([
      expect.objectContaining({ code: "runtime_error", file: "scene.js", line: 4 }),
    ]);
  });

  test("the scaffold has no findings", async () => {
    // An empty directory: in one with a reel.json, init only refreshes and writes no example scaffold.
    const dir = await tempDir();
    await initProject(dir);

    expect(await lint(dir)).toEqual([]);
  });
});

describe("lint speed", () => {
  test("lints a project of 200 modules quickly", async () => {
    const files: Record<string, string> = {
      "scene.html": `<reel-sequence>\n${Array.from({ length: 200 }, (_, i) => `  <reel-scene src="chapters/${i}"></reel-scene>\n`).join("")}</reel-sequence>\n`,
      "scene.js": "export default { build() {} };\n",
    };
    for (let i = 0; i < 200; i++) {
      files[`chapters/${i}/scene.html`] = `<style>
  :host { background: #111; color: #eee; font-family: system-ui, sans-serif; }
  .title { position: absolute; inset: 0; display: grid; place-items: center; font-size: 96px; }
  .bar { position: absolute; bottom: 0; height: 16px; width: 100%; background: url("bar.svg"); }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
<div class="scene"><h1 class="title">Chapter ${i}</h1><div class="bar"></div></div>
`;
      files[`chapters/${i}/bar.svg`] = '<svg xmlns="http://www.w3.org/2000/svg"/>';
      files[`chapters/${i}/scene.js`] = `export default {
  duration: 2,
  build({ q, tl, random }) {
    const dots = Array.from({ length: 20 }, () => random());
    tl.fromTo(q(".title"), { y: 80, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0)
      .fromTo(q(".bar"), { scaleX: 0 }, { scaleX: 1, duration: 2, ease: "none" }, 0);
    return undefined ?? dots.length;
  },
};
`;
    }
    const dir = await project(files);

    await lint(dir); // warm up the parsers
    // The best of three: on a shared machine one run can measure the
    // neighbours' load (1 s once at load 39, against 80–230 ms usually).
    const times: number[] = [];
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      expect(await lint(dir)).toEqual([]);
      times.push(performance.now() - started);
    }

    console.log(`lint: 200 modules in ${times.map((ms) => ms.toFixed(0)).join(", ")} ms`);
    expect(Math.min(...times)).toBeLessThan(1000);
  });
});
