import { stat } from "node:fs/promises";
import { chromium } from "playwright";
import { MODEL_ENV } from "../../audio/words.ts";
import { firstLine } from "../../tools.ts";
import { defineCommand } from "../command.ts";

type Tool = { name: string; found: boolean; version?: string; required: boolean };

const INSTALL: Record<string, string> = {
  ffmpeg: "install FFmpeg with your package manager (apt install ffmpeg, brew install ffmpeg)",
  chromium: "run `npx playwright install chromium`",
  "whisper-cli":
    "optional, for word timestamps in `reel audio`: install whisper.cpp (brew install whisper-cpp, or build github.com/ggml-org/whisper.cpp) so whisper-cli is on PATH",
  "whisper-model": `optional, for word timestamps in \`reel audio\`: download a ggml model (e.g. ggml-base.en.bin from huggingface.co/ggerganov/whisper.cpp) and set ${MODEL_ENV} to its path`,
};

export const doctor = defineCommand({
  name: "doctor",
  usage: "reel doctor [--json]",
  summary:
    "Report the external tools reel uses and how to install missing ones. Exits 1 when FFmpeg or Chromium is missing.",
  options: {},
  maxPositionals: 0,
  async run() {
    const tools = await Promise.all([ffmpeg(), browser(), whisper(), whisperModel()]);
    const width = Math.max(...tools.map((tool) => tool.name.length));
    const text = tools
      .map((tool) => {
        const status = tool.found ? `ok ${tool.version ?? ""}`.trimEnd() : "missing";
        return `${tool.name.padEnd(width)}  ${tool.found ? status : `${status}: ${INSTALL[tool.name]}`}`;
      })
      .join("\n");
    return {
      json: { tools },
      text,
      findings: [],
      failed: tools.some((tool) => tool.required && !tool.found),
    };
  },
});

async function ffmpeg(): Promise<Tool> {
  const line = await firstLine("ffmpeg", ["-version"]);
  return tool("ffmpeg", true, line, /^ffmpeg version (\S+)/);
}

async function whisper(): Promise<Tool> {
  const line = await firstLine("whisper-cli", ["--version"]);
  return tool("whisper-cli", false, line, /version:?\s+(\S+)/);
}

/** The build `reel` launches: Playwright's default headless Chromium. */
async function browser(): Promise<Tool> {
  try {
    const instance = await chromium.launch();
    const version = instance.version();
    await instance.close();
    return { name: "chromium", found: true, version, required: true };
  } catch {
    return { name: "chromium", found: false, required: true };
  }
}

async function whisperModel(): Promise<Tool> {
  const path = process.env[MODEL_ENV];
  const found =
    path !== undefined &&
    path !== "" &&
    ((await stat(path).catch(() => undefined))?.isFile() ?? false);
  return { name: "whisper-model", found, required: false };
}

function tool(name: string, required: boolean, line: string | undefined, pattern: RegExp): Tool {
  if (line === undefined) return { name, found: false, required };
  const version = pattern.exec(line)?.[1];
  return version === undefined
    ? { name, found: true, required }
    : { name, found: true, version, required };
}
