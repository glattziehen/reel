import { execFile } from "node:child_process";
import { cp, mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

/** The TypeScript compiler this checkout uses. */
export const tsc = fileURLToPath(new URL("../node_modules/.bin/tsc", import.meta.url));

/** The built CLI. */
export const cli = fileURLToPath(new URL("../dist/cli/reel.js", import.meta.url));

export const fixture = (name: string): string =>
  fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));

const repo = fileURLToPath(new URL("..", import.meta.url));

/**
 * A copy of the fixture project `name` in a new temporary directory, with
 * what `npm install` would put in its `node_modules`: this checkout as
 * `reel`, and its React. Commands write `.reel/` into the copy, never into
 * the shared fixture.
 */
export async function fixtureProject(name: string): Promise<string> {
  const root = await tempDir();
  await cp(fixture(name), root, { recursive: true });
  await linkModules(root);
  return root;
}

/** Links this checkout as `reel`, and its React and React's types, into `root/node_modules`. */
export async function linkModules(root: string): Promise<void> {
  await mkdir(join(root, "node_modules", "@types"), { recursive: true });
  await symlink(repo, join(root, "node_modules", "reel"), "dir");
  for (const name of ["react", "react-dom", "@types/react", "@types/react-dom"]) {
    await symlink(join(repo, "node_modules", name), join(root, "node_modules", name), "dir");
  }
}

/** Hides every Vulkan driver but Chromium's own CPU renderer, as on a Linux machine without a GPU. */
export const CPU_ONLY = { VK_LOADER_DRIVERS_SELECT: "*swiftshader*" };

export type Run = { code: number; stdout: string; stderr: string };

/** Runs the built CLI and returns its exit code and output. */
export function reel(...args: string[]): Promise<Run> {
  return reelWith({}, ...args);
}

/** Runs the built CLI in the project at `cwd`. */
export function reelIn(cwd: string, ...args: string[]): Promise<Run> {
  return reelWith({ cwd }, ...args);
}

/**
 * Runs the built CLI with extra Node flags or a replaced environment. A
 * replaced environment keeps the test file's `TMPDIR` unless it sets its own.
 */
export async function reelWith(
  options: { env?: NodeJS.ProcessEnv; nodeArgs?: string[]; cwd?: string },
  ...args: string[]
): Promise<Run> {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [...(options.nodeArgs ?? []), cli, ...args],
      {
        env: options.env ? { TMPDIR: process.env["TMPDIR"], ...options.env } : process.env,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

/**
 * Writes a project into a new temporary directory and returns its path. Its
 * `package.json` depends on reel unless `files` gives its own.
 */
export async function project(files: Record<string, string | Buffer>): Promise<string> {
  const root = await tempDir();
  const all = {
    "package.json": JSON.stringify({ private: true, dependencies: { reel: "file:" } }),
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

/** The project `reel init` scaffolds, set up as `fixtureProject` sets up a fixture. */
export async function scaffoldProject(): Promise<string> {
  const root = await project({
    "package.json": JSON.stringify({ private: true, type: "module", dependencies: { reel: "*" } }),
  });
  await cp(fileURLToPath(new URL("../templates/project", import.meta.url)), root, {
    recursive: true,
  });
  await linkModules(root);
  return root;
}

/** The MD5 of each decoded frame of a video, in order. */
export async function frameHashes(path: string): Promise<string[]> {
  const { stdout } = await run("ffmpeg", [
    "-v",
    "error",
    "-i",
    path,
    "-map",
    "0:v",
    "-f",
    "framemd5",
    "-",
  ]);
  return stdout
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.split(",").at(-1)!.trim());
}

/** A file's container duration in seconds. */
export async function duration(path: string): Promise<number> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    path,
  ]);
  return Number(stdout);
}

/** The MD5 of a file's audio packets and its container's duration in seconds. */
export async function audioOf(path: string): Promise<{ md5: string; duration: number }> {
  const [{ stdout: md5 }, seconds] = await Promise.all([
    run("ffmpeg", ["-v", "error", "-i", path, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]),
    duration(path),
  ]);
  return { md5: md5.trim(), duration: seconds };
}

/** Use one Chromium worker per command unless the test specifies a count. */
export const withWorkers = (args: string[]): string[] =>
  args.includes("--workers") ? args : [...args, "--workers", "1"];

/** An 8x8 PNG of one exact RGB colour, made by FFmpeg. */
export async function solidPng(rgb: [number, number, number]): Promise<Buffer> {
  const child = execFile(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      "8x8",
      "-i",
      "-",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
      "-",
    ],
    { encoding: "buffer" },
  );
  const chunks: Buffer[] = [];
  child.stdout!.on("data", (chunk: Buffer) => chunks.push(chunk));
  child.stdin!.end(Buffer.alloc(8 * 8 * 3, Buffer.from(rgb)));
  await new Promise((done) => child.on("close", done));
  return Buffer.concat(chunks);
}

/** The RGB value of one pixel of a PNG. */
export async function pixel(png: Buffer, x: number, y: number): Promise<[number, number, number]> {
  const child = execFile(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      "-",
      "-vf",
      `crop=1:1:${x}:${y}`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { encoding: "buffer" },
  );
  const chunks: Buffer[] = [];
  child.stdout!.on("data", (chunk: Buffer) => chunks.push(chunk));
  child.stdin!.end(png);
  await new Promise((done) => child.on("close", done));
  const [r, g, b] = Buffer.concat(chunks);
  return [r!, g!, b!];
}

/** Presentation times of every video frame in seconds, and the stream's duration. */
export async function frameTimes(path: string): Promise<{ times: number[]; duration: number }> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=time_base,duration:frame=pts",
    "-of",
    "json",
    path,
  ]);
  const parsed = JSON.parse(stdout) as {
    streams: { time_base: string; duration: string }[];
    frames: { pts: number }[];
  };
  const [num, den] = parsed.streams[0]!.time_base.split("/").map(Number);
  return {
    times: parsed.frames.map((frame) => (frame.pts * num!) / den!),
    duration: Number(parsed.streams[0]!.duration),
  };
}

/** Frame count, size, rate and codec of the first video stream, as ffprobe reports them. */
export async function probe(
  path: string,
): Promise<{ frames: number; width: number; height: number; fps: string; codec: string }> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-count_frames",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=nb_read_frames,width,height,r_frame_rate,codec_name",
    "-of",
    "json",
    path,
  ]);
  const [stream] = (
    JSON.parse(stdout) as {
      streams: {
        nb_read_frames: string;
        width: number;
        height: number;
        r_frame_rate: string;
        codec_name: string;
      }[];
    }
  ).streams;
  return {
    frames: Number(stream!.nb_read_frames),
    width: stream!.width,
    height: stream!.height,
    fps: stream!.r_frame_rate,
    codec: stream!.codec_name,
  };
}

/** Frame `index` of a video as a PNG. */
export async function videoFrame(path: string, index: number): Promise<Buffer> {
  const { stdout } = await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      path,
      "-vf",
      `select=eq(n\\,${index})`,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
      "-",
    ],
    { encoding: "buffer" },
  );
  return stdout;
}
