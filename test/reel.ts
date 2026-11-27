import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../dist/cli/reel.js", import.meta.url));

export const fixture = (name: string): string =>
  fileURLToPath(new URL(`fixtures/${name}`, import.meta.url));

/** Runs the built CLI and returns its exit code and output. */
export async function reel(
  ...args: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await promisify(execFile)("node", [cli, ...args]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

/** Frame count, size and rate of the first video stream, as ffprobe reports them. */
export async function probe(
  path: string,
): Promise<{ frames: number; width: number; height: number; fps: string }> {
  const { stdout } = await promisify(execFile)("ffprobe", [
    "-v",
    "error",
    "-count_frames",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=nb_read_frames,width,height,r_frame_rate",
    "-of",
    "json",
    path,
  ]);
  const [stream] = (
    JSON.parse(stdout) as {
      streams: { nb_read_frames: string; width: number; height: number; r_frame_rate: string }[];
    }
  ).streams;
  return {
    frames: Number(stream!.nb_read_frames),
    width: stream!.width,
    height: stream!.height,
    fps: stream!.r_frame_rate,
  };
}
