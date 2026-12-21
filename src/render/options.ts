// The options of a render: the flags `reel render` takes, their limits and
// defaults, and the one check of their values. The CLI, the preview server
// and the viewer's Export dialog all use this module, so they cannot drift
// apart. No Node imports: the viewer bundles it.
import type { ParseArgsOptionsConfig } from "node:util";
import { parseNumber, parseRange, UsageError } from "../cli/parse.ts";
import type { Quality, RenderOptions } from "./encode.ts";

/**
 * The highest `fps` a render takes: above any display's rate, and far below
 * where FFmpeg stops keeping the rate it is given.
 */
export const MAX_FPS = 240;

export type Codec = NonNullable<RenderOptions["codec"]>;

/** The codec a render uses without `--codec`. */
export const DEFAULT_CODEC: Codec = "h264";

/** Each codec's encoder, CRF ceiling, presets and defaults for a full render and a draft. */
export const CODECS: Record<
  Codec,
  {
    label: string;
    /** The FFmpeg encoder, as `--help` names it. */
    encoder: string;
    maxCrf: number;
    presets: readonly string[];
    defaults: Record<Quality, { crf: number; preset: string }>;
  }
> = {
  h264: {
    label: "H.264",
    encoder: "libx264",
    maxCrf: 51,
    presets: [
      "ultrafast",
      "superfast",
      "veryfast",
      "faster",
      "fast",
      "medium",
      "slow",
      "slower",
      "veryslow",
      "placebo",
    ],
    defaults: { full: { crf: 18, preset: "medium" }, draft: { crf: 28, preset: "ultrafast" } },
  },
  av1: {
    label: "AV1",
    encoder: "10-bit libsvtav1",
    maxCrf: 63,
    presets: Array.from({ length: 14 }, (_, i) => String(i)),
    defaults: { full: { crf: 32, preset: "7" }, draft: { crf: 40, preset: "10" } },
  },
};

/** The file types a render writes, by extension. */
export const CONTAINERS = { ".mp4": "video/mp4", ".mkv": "video/x-matroska" } as const;

export type Container = keyof typeof CONTAINERS;

/** The flags that shape the output, as `parseArgs` reads them; `reel render` adds `--video` and `--workers`. */
export const RENDER_FLAGS = {
  output: { type: "string", short: "o" },
  range: { type: "string" },
  scene: { type: "string" },
  fps: { type: "string" },
  draft: { type: "boolean", default: false },
  scale: { type: "string" },
  capture: { type: "string" },
  codec: { type: "string" },
  crf: { type: "string" },
  preset: { type: "string" },
} as const satisfies ParseArgsOptionsConfig;

/**
 * What each flag does, in a sentence or two: `reel render --help` lists
 * them, and the viewer's Export dialog shows each beside its field.
 */
export const RENDER_FLAG_HELP: Record<keyof typeof RENDER_FLAGS, string> = {
  output: "The file to write. Its extension, .mp4 or .mkv, picks the container.",
  range:
    "Only frames a to b, both included, as a-b. Negative numbers count from the end: -30--1 is the last 30.",
  scene: "Only the clip with this name. A range then counts from the clip's first frame.",
  fps: "Frames per second of the file; default the video's own. The video keeps its length: a higher rate shows more in-between moments.",
  draft:
    "A quick review copy: half the width and height, and a fast encode of lower quality. Full renders at the final size and quality.",
  scale:
    "Multiplies the width and height, keeping the layout: 2 turns 1920×1080 into 3840×2160. Default 1.",
  capture:
    "The size the browser draws each frame at, as a multiple of the video's own size, before it is scaled to the output. At least the scale; above it is sharper for slow-moving text, but slower. Default 2, or the scale if larger.",
  codec:
    "How the picture is compressed. h264 plays everywhere; av1 makes smaller files but encodes more slowly.",
  crf: "The quality to aim for: lower is better and makes a larger file.",
  preset:
    "How long the encoder works per frame: a slower preset makes a smaller file at the same quality.",
};

/** The flags' values as given: strings, and `draft` on or off. */
export type RenderFlags = {
  -readonly [K in keyof typeof RENDER_FLAGS]?: K extends "draft" ? boolean : string;
};

/** What the flags settle of a render. */
export type RenderSettings = Pick<
  RenderOptions,
  "quality" | "scale" | "capture" | "range" | "scene" | "fps" | "codec" | "crf" | "preset"
>;

/** The H.264 and AV1 lines of `reel render --help`, from the limits checked here. */
export const CODEC_HELP = (Object.keys(CODECS) as Codec[])
  .map((codec) => {
    const { label, encoder, maxCrf, presets, defaults } = CODECS[codec];
    const { full, draft } = defaults;
    const range = /^\d+$/.test(presets[0]!)
      ? `${presets[0]}–${presets.at(-1)}`
      : `${presets[0]} through ${presets.at(-1)}`;
    const by = codec === DEFAULT_CODEC ? `default, ${encoder}` : encoder;
    return `${label} (${by}): --crf 0–${maxCrf}, --preset ${range} (${full.crf}/${full.preset}, draft ${draft.crf}/${draft.preset}).`;
  })
  .join("\n");

/**
 * Captured pixels per CSS pixel of a full render at `scale` without
 * `--capture`: at least 2, as a 1× capture made slow text motion jiggle.
 */
export const defaultCapture = (scale: number): number => Math.max(2, scale);

/** Presets for a message: numbered ones as `0, 1, …, 13`, named ones in full. */
function presetList(presets: readonly string[]): string {
  return /^\d+$/.test(presets[0]!)
    ? `${presets[0]}, ${presets[1]}, …, ${presets.at(-1)}`
    : presets.join(", ");
}

/** The extension of a file name: `.mp4` or `.mkv`, or `undefined` for any other. */
export function containerOf(name: string): Container | undefined {
  const extension = /\.[^./\\]*$/.exec(name)?.[0].toLowerCase();
  return extension !== undefined && Object.hasOwn(CONTAINERS, extension)
    ? (extension as Container)
    : undefined;
}

/** Checks the flags' values together, throwing a `UsageError` that names the flag at fault. */
export function parseRenderFlags(flags: RenderFlags): RenderSettings {
  if (flags.draft === true && (flags.scale !== undefined || flags.capture !== undefined)) {
    throw new UsageError("--draft cannot be combined with --scale or --capture");
  }
  if (flags.output !== undefined && containerOf(flags.output) === undefined) {
    throw new UsageError(`--output must end in .mp4 or .mkv, got "${flags.output}"`);
  }
  const scale = flags.scale === undefined ? 1 : parseNumber("scale", flags.scale, { min: 1 });
  const capture =
    flags.capture === undefined ? undefined : parseNumber("capture", flags.capture, { min: scale });
  const fps =
    flags.fps === undefined ? undefined : parseNumber("fps", flags.fps, { integer: true, min: 1 });
  if (fps !== undefined && fps > MAX_FPS) {
    throw new UsageError(`--fps must be at most ${MAX_FPS}, got ${fps}`);
  }
  const codec = flags.codec ?? DEFAULT_CODEC;
  if (!Object.hasOwn(CODECS, codec)) {
    throw new UsageError(`--codec must be h264 or av1, got "${codec}"`);
  }
  const { maxCrf, presets } = CODECS[codec as Codec];
  const crf =
    flags.crf === undefined ? undefined : parseNumber("crf", flags.crf, { integer: true, min: 0 });
  if (crf !== undefined && crf > maxCrf) {
    throw new UsageError(`--crf must be at most ${maxCrf} for ${codec}, got ${crf}`);
  }
  if (flags.preset !== undefined && !presets.includes(flags.preset)) {
    throw new UsageError(
      `--preset for ${codec} must be one of ${presetList(presets)}, got "${flags.preset}"`,
    );
  }
  return {
    quality: flags.draft === true ? "draft" : "full",
    scale,
    ...(capture === undefined ? {} : { capture }),
    ...(flags.range === undefined ? {} : { range: parseRange(flags.range) }),
    ...(flags.scene === undefined ? {} : { scene: flags.scene }),
    ...(fps === undefined ? {} : { fps }),
    codec: codec as Codec,
    ...(crf === undefined ? {} : { crf }),
    ...(flags.preset === undefined ? {} : { preset: flags.preset }),
  };
}

/** The flags as `reel render` arguments, in the order of `RENDER_FLAGS`. */
export function renderArgs(flags: RenderFlags): string[] {
  return (Object.keys(RENDER_FLAGS) as (keyof RenderFlags)[]).flatMap((name) => {
    const value = flags[name];
    if (value === undefined || value === false) return [];
    // `=` keeps a range from the end, `-30--1`, from reading as a flag.
    return value === true ? [`--${name}`] : [`--${name}=${value}`];
  });
}

/**
 * Whether `value` has the shape of `RenderFlags`: known names, each of its
 * type, and strings a command line can carry (no NUL byte).
 */
export function isRenderFlags(value: unknown): value is RenderFlags {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(([name, one]) => {
    if (!Object.hasOwn(RENDER_FLAGS, name)) return false;
    if (RENDER_FLAGS[name as keyof RenderFlags].type === "boolean") return typeof one === "boolean";
    return typeof one === "string" && !one.includes("\0");
  });
}
