// Runs the eval prompts: per prompt, `reel init` in a fresh temporary
// directory, then Claude Code headless with the prompt in it. Not part of
// `npm test`: each run costs money and takes minutes.
//
//   node test/evals/run.ts --pass <name> [--model <model>] [--timeout <minutes>] [prompt…]
//
// Writes test/evals/runs/<pass>/<prompt>/: manifest.json, transcript.jsonl,
// the overview sheets of `reel frames`, the final render and a copy of the
// project's src/. `node test/evals/summary.ts` prints one table over all runs.
import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import type { Finding } from "../../src/checks/findings.ts";
import { recordDashboard } from "./footage.ts";
import { stillShare } from "./still.ts";

const run = promisify(execFile);
const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "../..");
const cli = join(repo, "dist/cli/reel.js");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    pass: { type: "string" },
    model: { type: "string" },
    timeout: { type: "string", default: "20" },
  },
});
if (values.pass === undefined)
  throw new Error("--pass <name> is required: runs go to test/evals/runs/<name>/");
const pass = values.pass;
const timeoutMs = Number(values.timeout) * 60_000;

const all = (await readdir(join(here, "prompts"))).filter((f) => f.endsWith(".md")).sort();
const prompts =
  positionals.length === 0 ? all : all.filter((f) => positionals.some((p) => f.startsWith(p)));

/** Files a prompt says the user provides, made in the project before the agent starts. */
const SETUP: Record<string, (project: string) => Promise<void>> = {
  // A screen recording: typing from 1 s to 5.1 s, results filling in from 5.9 s.
  "7-footage": (project) => recordDashboard(join(project, "demo.mp4")),
  "5-beats": async (project) => {
    // A kick on every beat at 128 BPM and a hi-hat between, after 0.3 s of silence.
    const beat = 60 / 128;
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `aevalsrc='0.8*sin(2*PI*55*mod(t,${beat}))*exp(-mod(t,${beat})*25)+0.2*(2*random(0)-1)*exp(-mod(t+${beat / 2},${beat})*60)':s=44100:d=16`,
      "-af",
      "adelay=300:all=1,atrim=0:16",
      join(project, "track.wav"),
    ]);
  },
};

type ReelCommand = { at: string; args: string[]; cwd: string; exitCode: number; seconds: number };

await run("npm", ["run", "build"], { cwd: repo });

for (const file of prompts) {
  const id = basename(file, ".md");
  const out = join(here, "runs", pass, id);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  process.stderr.write(`${pass}/${id}: `);
  const manifest = await runOne(id, await readFile(join(here, "prompts", file), "utf8"), out);
  await writeFile(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stderr.write(
    `${manifest.wallSeconds} s, ${manifest.toolCalls} tool calls, ${manifest.reelCommands.length} reel commands, ` +
      `final check exit ${manifest.final.check.exitCode}, mp4 ${manifest.final.render.ok}\n`,
  );
}

async function runOne(id: string, prompt: string, out: string) {
  const project = join(await mkdtemp(join(tmpdir(), `reel-eval-${id}-`)), id);
  await run(process.execPath, [cli, "init", project]);
  // What the agent started from, so the summary can tell its own files apart.
  await cp(join(project, "src"), join(out, "scaffold"), { recursive: true });
  await SETUP[id]?.(project);
  const log = join(out, "reel-commands.jsonl");
  await writeFile(log, "");

  const args = [
    "-p",
    prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    // Nobody is there to answer a permission prompt. bypassPermissions is
    // refused where a managed policy disables it, and --allowedTools Bash did
    // not stop Bash prompting (Claude Code 2.1.332), so auto mode approves.
    "--permission-mode",
    "auto",
    "--permission-prompts",
    "none",
    // Only the project's own instructions: no user settings, CLAUDE.md or MCP servers.
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--no-session-persistence",
    ...(values.model === undefined ? [] : ["--model", values.model]),
  ];
  const started = Date.now();
  const child = spawn("claude", args, {
    cwd: project,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      REEL_EVAL_LOG: log,
      NODE_OPTIONS: `${process.env["NODE_OPTIONS"] ?? ""} --import ${join(here, "hook.ts")}`.trim(),
    },
  });
  const transcript = createWriteStream(join(out, "transcript.jsonl"));
  child.stderr.pipe(createWriteStream(join(out, "claude-stderr.txt")));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
  }, timeoutMs);
  const events: Record<string, unknown>[] = [];
  for await (const line of createInterface({ input: child.stdout })) {
    transcript.write(`${line}\n`);
    try {
      events.push(JSON.parse(line));
    } catch {
      // Not an event: kept in the transcript only.
    }
  }
  const exitCode = await new Promise<number | null>((done) => {
    if (child.exitCode !== null || child.signalCode !== null) done(child.exitCode);
    else child.once("exit", (code) => done(code));
  });
  clearTimeout(timer);
  transcript.end();
  const wallSeconds = Math.round((Date.now() - started) / 1000);

  const reelCommands = (await readFile(log, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ReelCommand);
  const final = await finish(project, out);
  await cp(join(project, "src"), join(out, "src"), { recursive: true });
  return {
    prompt: id,
    pass,
    project,
    startedAt: new Date(started).toISOString(),
    wallSeconds,
    timedOut,
    claudeExitCode: exitCode,
    ...transcriptStats(events),
    reelCommands,
    // Exit 1 reports error findings; exit 2 means the command could not run.
    reelExit1: reelCommands.filter((c) => c.exitCode === 1).length,
    reelExit2: reelCommands.filter((c) => c.exitCode === 2).length,
    final,
    // How much the video moves; summary.ts reads the source for how.
    stillShare: final.render.ok ? await stillShare(join(out, "render.mp4")) : null,
  };
}

type Block = {
  type: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
};
type Usage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
};

/** Tokens, cost, tool calls and the skill files read, from the stream-json events. */
function transcriptStats(events: Record<string, unknown>[]) {
  const init = events.find((e) => e["type"] === "system" && e["subtype"] === "init");
  const result = events.find((e) => e["type"] === "result");
  const calls = new Map<string, Block>();
  let sheetsOpened = 0;
  const failed: { tool: string; input: string; error: string }[] = [];
  const byMessage = new Map<string, Usage>();
  for (const event of events) {
    const message = event["message"] as
      | { id?: string; content?: Block[]; usage?: Usage }
      | undefined;
    if (event["type"] === "assistant" && message?.id !== undefined && message.usage !== undefined) {
      byMessage.set(message.id, message.usage);
    }
    for (const block of message?.content ?? []) {
      if (block.type === "tool_use" && block.id !== undefined) calls.set(block.id, block);
      if (block.type === "tool_result" && !block.is_error) {
        const call = calls.get(block.tool_use_id ?? "");
        if (
          call?.name === "Read" &&
          /(?:sheet|cuts)-[^/]*\.png$/.test(String(call.input?.["file_path"]))
        )
          sheetsOpened++;
      }
      if (block.type === "tool_result" && block.is_error === true) {
        const call = calls.get(block.tool_use_id ?? "");
        const error =
          typeof block.content === "string" ? block.content : JSON.stringify(block.content);
        failed.push({
          tool: call?.name ?? "?",
          input: JSON.stringify(call?.input ?? {}).slice(0, 300),
          error: error.slice(0, 500),
        });
      }
    }
  }
  // A run that was stopped has no result event: sum the messages' own usage.
  const usage: Usage =
    (result?.["usage"] as Usage | undefined) ?? sumUsage([...byMessage.values()]);
  const byName: Record<string, number> = {};
  for (const call of calls.values()) byName[call.name ?? "?"] = (byName[call.name ?? "?"] ?? 0) + 1;
  const skillFiles = [...calls.values()]
    .flatMap((call) =>
      [...JSON.stringify(call.input ?? {}).matchAll(/skills\/reel\/([\w-]+\.md)/g)].map(
        (m) => m[1]!,
      ),
    )
    .filter((name, i, names) => names.indexOf(name) === i);
  return {
    model: (init?.["model"] as string | undefined) ?? null,
    claudeVersion: (init?.["claude_code_version"] as string | undefined) ?? null,
    tokens: {
      input: usage.input_tokens ?? 0,
      cacheCreation: usage.cache_creation_input_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
    },
    costUsd: (result?.["total_cost_usd"] as number | undefined) ?? null,
    turns: (result?.["num_turns"] as number | undefined) ?? null,
    finalMessage: (result?.["result"] as string | undefined) ?? null,
    toolCalls: calls.size,
    sheetsOpened,
    toolCallsByName: byName,
    failedToolCalls: failed,
    skillFilesRead: skillFiles,
  };
}

function sumUsage(all: Usage[]): Usage {
  const sum = (key: keyof Usage) => all.reduce((total, usage) => total + (usage[key] ?? 0), 0);
  return {
    input_tokens: sum("input_tokens"),
    output_tokens: sum("output_tokens"),
    cache_read_input_tokens: sum("cache_read_input_tokens"),
    cache_creation_input_tokens: sum("cache_creation_input_tokens"),
  };
}

/** The runner's own `reel check`, `reel frames` and `reel render` on what the agent left. */
async function finish(project: string, out: string) {
  const reel = async (...args: string[]) => {
    const started = Date.now();
    try {
      const { stdout } = await run(process.execPath, [cli, ...args, "--json"], {
        cwd: project,
        maxBuffer: 64 << 20,
      });
      return { exitCode: 0, json: parse(stdout), seconds: (Date.now() - started) / 1000 };
    } catch (error) {
      const failed = error as { code?: number; stdout?: string; stderr?: string };
      return {
        exitCode: failed.code ?? -1,
        json: parse(failed.stdout ?? ""),
        stderr: failed.stderr,
        seconds: (Date.now() - started) / 1000,
      };
    }
  };
  const check = await reel("check");
  const findings = (check.json?.["findings"] as Finding[] | undefined) ?? [];
  const count = (severity: Finding["severity"]) =>
    findings.filter((f) => f.severity === severity).length;
  const frames = await reel("frames", "-o", join(out, "frames"));
  const mp4 = join(out, "render.mp4");
  const render = await reel("render", "-o", mp4);
  const ok = await stat(mp4).then(
    (s) => s.size > 0,
    () => false,
  );
  return {
    check: {
      exitCode: check.exitCode,
      errors: count("error"),
      notes: count("note"),
      findings,
      error: check.json?.["error"],
    },
    frames: {
      exitCode: frames.exitCode,
      sheets: frames.json?.["sheets"] ?? [],
      error: frames.json?.["error"],
    },
    render: {
      ok,
      exitCode: render.exitCode,
      frames: render.json?.["frames"],
      seconds: render.json?.["seconds"],
      renderSeconds: render.seconds,
      error: render.json?.["error"],
    },
  };
}

function parse(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}
