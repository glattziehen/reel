import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** The one video of a project that has one, relative to the project root. */
export const VIDEO_FILE = "src/video.tsx";

/** Each `.tsx` file directly in it is a video named by the file. */
export const VIDEOS_DIR = "src/videos";

/** The name of the video in `VIDEO_FILE`, and only of it, so a name always means one file. */
const DEFAULT_NAME = "video";

/** A name that is safe in a file name and on a command line; short enough for `findings-<name>.json` and its staging file. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** One video of a project, and where its output goes by default. */
export type Video = {
  name: string;
  /** Its module, relative to the project root. */
  file: string;
  /** `.reel/findings.json`, or `.reel/findings-<name>.json`; relative to the project root. */
  findings: string;
  /** `.reel/frames`, or `.reel/frames-<name>`; relative to the project root. */
  frames: string;
  /** `render.mp4`, or `render-<name>.mp4`; relative to the current directory, as `-o` is. */
  render: string;
  /** `comments`, or `comments-<name>`: its review comments are `.reel/<stem>.json` and `.md`. */
  comments: string;
};

/** Whether `name` can name a video: letters, digits, `-` and `_`, at most 64. */
export const isVideoName = (name: string): boolean => NAME.test(name);

/** The name of the video whose file is `path`, one `isVideoFile` accepts. */
export const nameOfVideoFile = (path: string): string =>
  path === VIDEO_FILE ? DEFAULT_NAME : path.slice(`${VIDEOS_DIR}/`.length, -".tsx".length);

/** Whether the project file `path` is where a video lives, in any revision. */
export const isVideoFile = (path: string): boolean =>
  path === VIDEO_FILE || /^src\/videos\/[^/]+\.tsx$/.test(path);

/** The video `name` would be; whether its file exists is not checked. */
export function videoNamed(name: string): Video {
  // The one video of a single-video project keeps the paths it always had.
  const own = name === DEFAULT_NAME;
  const file = own ? VIDEO_FILE : `${VIDEOS_DIR}/${name}.tsx`;
  return {
    name,
    file,
    findings: own ? ".reel/findings.json" : `.reel/findings-${name}.json`,
    frames: own ? ".reel/frames" : `.reel/frames-${name}`,
    render: own ? "render.mp4" : `render-${name}.mp4`,
    comments: own ? "comments" : `comments-${name}`,
  };
}

/**
 * The project's videos, sorted by name: `src/video.tsx` as `video`, and
 * each `src/videos/<name>.tsx` as `<name>`. Throws on a file whose name
 * cannot be a video's.
 */
export async function listVideos(root: string): Promise<Video[]> {
  const entries = await readdir(join(root, VIDEOS_DIR), { withFileTypes: true }).catch(() => []);
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
    .map((entry) => entry.name.slice(0, -".tsx".length));
  for (const name of names) {
    const file = `${VIDEOS_DIR}/${name}.tsx`;
    if (name === DEFAULT_NAME) {
      throw new Error(`${file}: "${DEFAULT_NAME}" names ${VIDEO_FILE}; rename the file`);
    }
    if (!NAME.test(name)) {
      throw new Error(
        `${file}: a video's name is up to 64 letters, digits, "-" and "_", starting with a letter or digit; rename the file`,
      );
    }
  }
  if (existsSync(join(root, VIDEO_FILE))) names.push(DEFAULT_NAME);
  // Code-unit order, the same on every machine.
  return names.sort().map(videoNamed);
}

/**
 * The project around `dir` and the video `name` of it; without `name`, its
 * only video. Throws naming the videos when `name` is not one, or is
 * missing and there are several.
 */
export async function locateVideo(
  dir: string,
  name?: string,
): Promise<{ root: string; video: Video }> {
  const { root, videos } = await locateVideos(dir, name);
  return { root, video: onlyVideo(videos) };
}

/** The one video of `videos`; throws naming them when there are several. */
export function onlyVideo(videos: Video[]): Video {
  if (videos.length > 1) {
    throw new Error(
      `this project has ${videos.length} videos; name one with --video <name>: ${names(videos)}`,
    );
  }
  return videos[0]!;
}

/**
 * The project around `dir` and the video `name`, or every video without
 * `name`. Throws when the project has none, or `name` is not one of them.
 */
export async function locateVideos(
  dir: string,
  name?: string,
): Promise<{ root: string; videos: Video[] }> {
  const root = await locateProject(dir);
  return { root, videos: chooseVideos(root, await listVideos(root), name) };
}

/**
 * The video `name` of the project at `root`'s `videos`, or all of them
 * without `name`. Throws when there are none, or `name` is not one of them.
 */
export function chooseVideos(root: string, videos: Video[], name?: string): Video[] {
  if (videos.length === 0) {
    throw new Error(
      `${root} has no video: the default export of ${VIDEO_FILE}, or of each ${VIDEOS_DIR}/<name>.tsx`,
    );
  }
  if (name === undefined) return videos;
  const video = videos.find((one) => one.name === name);
  if (video === undefined) {
    throw new Error(`no video named "${name}"; this project has ${names(videos)}`);
  }
  return [video];
}

const names = (videos: Video[]) => videos.map((video) => video.name).join(", ");

/**
 * The project around `dir`: the nearest directory whose `package.json` lists
 * `reel` in `dependencies` or `devDependencies`. Returns its absolute path.
 */
export async function locateProject(dir: string): Promise<string> {
  const start = resolve(dir);
  for (let root = start; ; root = dirname(root)) {
    if (await dependsOnReel(join(root, "package.json"))) return root;
    if (dirname(root) === root) {
      throw new Error(
        `${start} is not inside a reel project: no package.json that depends on reel; run \`reel init\` first`,
      );
    }
  }
}

/** Whether the `package.json` at `path` lists reel; false when there is none. */
export async function dependsOnReel(path: string): Promise<boolean> {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined) return false;
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  const { dependencies, devDependencies } = (manifest ?? {}) as Record<string, unknown>;
  return [dependencies, devDependencies].some(
    (deps) => typeof deps === "object" && deps !== null && Object.hasOwn(deps, "reel"),
  );
}

/**
 * The directory `path` (project-relative) inside the project, created as
 * needed, with every component a real directory: a symlink there could send
 * a render's output out of the project.
 */
export async function realDirectory(root: string, path: string): Promise<string> {
  let dir = root;
  for (const part of path.split("/")) {
    dir = join(dir, part);
    const info = await lstat(dir).catch(() => undefined);
    if (info === undefined) await mkdir(dir).catch(() => {});
    const made = await lstat(dir);
    if (made.isSymbolicLink() || !made.isDirectory()) {
      throw new Error(`${path} must be a directory in the project, not a link`);
    }
  }
  return dir;
}
