import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { templatesDir } from "../src/assets.ts";
import { catalog, type Finding } from "../src/checks/findings.ts";
import { linkModules, project, reelIn, withWorkers } from "./reel.ts";

const run = promisify(execFile);
const skill = join(templatesDir, "skill");
const read = (name: string) => readFile(join(skill, name), "utf8");
const topics = (await readdir(skill)).filter((name) => name !== "SKILL.md").sort();

/** Fenced code blocks whose first line names a project file: `// src/video.tsx`. */
function examples(markdown: string): { path: string; code: string }[] {
  const blocks = [...markdown.matchAll(/^```\w*\n([^]*?)^```$/gm)].map((match) => match[1]!);
  return blocks.flatMap((code) => {
    const path = /^\/\/ ((?:src|public)\/\S+)\n/.exec(code)?.[1];
    return path === undefined ? [] : [{ path, code }];
  });
}

/**
 * Files the examples use but cannot carry, made with FFmpeg: the sound and
 * footage a user would provide.
 */
const ASSETS: Record<string, string[]> = {
  "public/music.mp3": ["-f", "lavfi", "-i", "sine=f=220:d=12", "-af", "volume=0.3"],
  "public/whoosh.mp3": ["-f", "lavfi", "-i", "anoisesrc=d=0.6:a=0.2", "-af", "afade=t=out:d=0.5"],
  "src/footage.mp4": ["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=6", "-pix_fmt", "yuv420p"],
  "public/photo.jpg": ["-f", "lavfi", "-i", "testsrc2=s=1280x720:d=1", "-frames:v", "1"],
  "public/wave.gif": ["-f", "lavfi", "-i", "testsrc2=s=240x240:r=10:d=1", "-loop", "0"],
  // The example zooms in by the pixels of a 1920×1080 recording.
  "public/signup.mp4": [
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=1920x1080:r=30:d=9",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
  ],
  "public/voice/01.wav": ["-f", "lavfi", "-i", "sine=f=330:d=4.68"],
  "public/voice/02.wav": ["-f", "lavfi", "-i", "sine=f=330:d=5.18"],
};

/** Words of a line, timed at 30 fps: in `seconds`, then as frames. */
function timed(...words: [text: string, t0: number, t1: number][]) {
  return words.map(([text, t0, t1]) => ({
    text,
    t0,
    t1,
    f0: Math.round(t0 * 30),
    f1: Math.round(t1 * 30),
  }));
}

/**
 * Files the examples import that a command writes: `reel audio --json` of
 * the voice lines above, as whisper.cpp would transcribe them. The first
 * word is wider than the example's caption box, which must wrap it.
 */
const OUTPUTS: Record<string, unknown> = {
  "src/voice/01.json": {
    duration: 4.68,
    frames: 141,
    fps: 30,
    beats: [],
    beatFrames: [],
    words: timed(
      ["Supercalifragilisticexpialidocious,", 0.2, 0.9],
      ["costs", 1.1, 1.5],
      ["rise", 1.5, 1.8],
      ["a", 1.8, 1.9],
      ["little", 1.9, 2.2],
      ["more.", 2.2, 2.7],
      ["Here", 3.0, 3.2],
      ["is", 3.2, 3.3],
      ["how", 3.3, 3.5],
      ["to", 3.5, 3.6],
      ["stop", 3.6, 3.9],
      ["that.", 3.9, 4.4],
    ),
    findings: [],
  },
  "src/voice/02.json": {
    duration: 5.18,
    frames: 156,
    fps: 30,
    beats: [],
    beatFrames: [],
    words: timed(
      ["One", 0.3, 0.6],
      ["switch,", 0.6, 1.2],
      ["and", 1.5, 1.7],
      ["the", 1.7, 1.8],
      ["costs", 1.8, 2.3],
      ["stop", 2.3, 2.7],
      ["rising.", 2.7, 3.4],
    ),
    findings: [],
  },
};

/**
 * A project of the scaffold's tsconfig and stylesheet, `files`, and any asset
 * they name. Without a video among them (`src/video.tsx`, `src/videos/*`),
 * each scene's exported component plays in a clip of its own.
 */
async function exampleProject(files: { path: string; code: string }[]): Promise<string> {
  const root = await project({});
  await linkModules(root);
  // The icons and fonts topics have the agent install these from npm.
  await mkdir(join(root, "node_modules/@fontsource-variable"));
  for (const name of ["lucide", "lucide-react", "@fontsource-variable/inter"]) {
    const from = join(templatesDir, "..", "node_modules", name);
    await symlink(from, join(root, "node_modules", name), "dir");
  }
  await mkdir(join(root, "src"), { recursive: true });
  await copyFile(join(templatesDir, "project/tsconfig.json"), join(root, "tsconfig.json"));
  await copyFile(join(templatesDir, "project/src/styles.css"), join(root, "src/styles.css"));
  for (const { path, code } of files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), code);
  }
  if (!files.some((file) => /^src\/videos?[./]/.test(file.path))) {
    const scenes = files.flatMap(({ path, code }) =>
      [...code.matchAll(/^export function (\w+)\(\)/gm)].map((match) => ({
        name: match[1]!,
        from: `./${path.slice("src/".length).replace(/\.tsx$/, "")}`,
      })),
    );
    await writeFile(
      join(root, "src/video.tsx"),
      [
        `import { Clip, Reel, Montage } from "reel";`,
        ...scenes.map((scene) => `import { ${scene.name} } from "${scene.from}";`),
        `import "./styles.css";`,
        `export default function Video() {`,
        `  return (<Reel width={1920} height={1080} fps={30}><Montage>`,
        ...scenes.map((scene) => `<Clip name="${scene.name}" frames={90}><${scene.name} /></Clip>`),
        `  </Montage></Reel>);`,
        `}`,
      ].join("\n"),
    );
  }
  const text = files.map((file) => file.code).join("\n");
  for (const [path, output] of Object.entries(OUTPUTS)) {
    if (!text.includes(path.slice("src/".length))) continue;
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), JSON.stringify(output));
  }
  for (const [path, args] of Object.entries(ASSETS)) {
    if (!text.includes(path.replace(/^public\//, "/")) && !text.includes(path.split("/").pop()!)) {
      continue;
    }
    await mkdir(dirname(join(root, path)), { recursive: true });
    await run("ffmpeg", ["-v", "error", "-y", ...args, join(root, path)]);
  }
  return root;
}

describe("the skill", () => {
  test("findings.md lists every code of the catalog, once", async () => {
    const codes = [...(await read("findings.md")).matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
    expect(codes.toSorted()).toEqual(Object.keys(catalog).toSorted());
  });

  test("SKILL.md links every topic, and each topic opens with when to read it", async () => {
    const router = await read("SKILL.md");
    const linked = [...router.matchAll(/\]\(([\w-]+\.md)\)/g)].map((m) => m[1]);
    expect([...new Set(linked)].toSorted()).toEqual(topics);
    for (const topic of topics) {
      expect((await read(topic)).split("\n")[0], topic).toMatch(/^Read this (before|when|only)\b/);
    }
  });

  test("topic links point to existing files and sections", async () => {
    for (const name of ["SKILL.md", ...topics]) {
      for (const [, file, section] of (await read(name)).matchAll(
        /\]\(([\w-]+\.md)?(?:#([\w-]+))?\)/g,
      )) {
        const target = await read(file ?? name);
        if (!section) continue;
        const headings = [...target.matchAll(/^#+ (.+)$/gm)].map((m) =>
          m[1]!
            .toLowerCase()
            .replace(/[^\w -]/g, "")
            .replaceAll(" ", "-"),
        );
        expect(headings, name).toContain(section);
      }
    }
  });

  // The examples are what an agent copies: each must pass `reel check` as written.
  // Each is a whole 1920×1080 video, media.md's with footage to extract: on a
  // 4-vCPU CI runner media.md ran past the suite's 60 s beside the others.
  describe.concurrent("examples pass reel check", { timeout: 180_000 }, () => {
    test.each(["SKILL.md", ...topics])("%s", async (name) => {
      const files = examples(await read(name));
      const videos = files.filter((file) => file.path === "src/video.tsx");
      const rest = files.filter((file) => file.path !== "src/video.tsx");
      // Each video example in a project of its own; scenes no video imports in one more, so each plays.
      const imported = (file: { path: string }) =>
        videos.some((video) => video.code.includes(`"./${file.path.slice(4, -4)}"`));
      const projects = [
        ...videos.map((video) => [...rest, video]),
        ...(rest.length > 0 && (videos.length === 0 || !rest.every(imported)) ? [rest] : []),
      ];
      await Promise.all(
        projects.map(async (project) => {
          const root = await exampleProject(project);
          const result = await reelIn(root, "check", ...withWorkers(["--json"]));
          // Several videos report one result each.
          const output = JSON.parse(result.stdout) as
            | { findings: Finding[] }
            | { videos: { findings: Finding[] }[] };
          const findings =
            "videos" in output ? output.videos.flatMap((one) => one.findings) : output.findings;
          const video = project.find((file) => file.path === "src/video.tsx");
          const label = video?.code.split("\n").slice(0, 8).join("\n") ?? name;
          expect(
            findings.map((f) => `${f.code}: ${f.message}`),
            label,
          ).toEqual([]);
          expect(result.code, label).toBe(0);
        }),
      );
    });
  });
});
