// Prints one Markdown table over every eval run in test/evals/runs/:
//
//   node test/evals/summary.ts [pass…]
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runs = fileURLToPath(new URL("runs", import.meta.url));
const templates = fileURLToPath(new URL("../../templates/project/src", import.meta.url));

/**
 * The run's scripts the agent wrote or changed: a scaffold file left as
 * `reel init` wrote it is most likely not in the video, and its `appear`
 * calls would count for nothing. The run's own copy of the scaffold is the
 * baseline; runs from before it was kept compare with today's templates.
 */
async function authored(run: string): Promise<string> {
  const src = join(run, "src");
  const kept = join(run, "scaffold");
  const scaffold = (await readdir(kept).then(
    () => true,
    () => false,
  ))
    ? kept
    : templates;
  const paths = (await readdir(src, { recursive: true }).catch(() => [])).filter((path) =>
    /\.[jt]sx?$/.test(path),
  );
  const texts = await Promise.all(
    paths.map(async (path) => {
      const text = await readFile(join(src, path), "utf8");
      const original = await readFile(join(scaffold, path), "utf8").catch(() => null);
      return text === original ? "" : text;
    }),
  );
  return texts.join("\n");
}
const wanted = process.argv.slice(2);

type Manifest = {
  prompt: string;
  pass: string;
  wallSeconds: number;
  timedOut: boolean;
  tokens: { input: number; cacheCreation: number; cacheRead: number; output: number };
  costUsd: number | null;
  toolCalls: number;
  failedToolCalls: unknown[];
  reelCommands: { args: string[]; exitCode: number }[];
  reelExit1: number;
  reelExit2: number;
  skillFilesRead: string[];
  stillShare?: number | null;
  final: {
    check: {
      exitCode: number;
      errors: number;
      warnings: number;
      infos: number;
      findings: { code: string }[];
    };
    render: { ok: boolean };
  };
};

const passes = (await readdir(runs).catch(() => []))
  .filter((p) => wanted.length === 0 || wanted.includes(p))
  .sort();
const rows: string[][] = [];
for (const pass of passes) {
  for (const prompt of (await readdir(join(runs, pass))).sort()) {
    const text = await readFile(join(runs, pass, prompt, "manifest.json"), "utf8").catch(
      () => null,
    );
    if (text === null) continue;
    const m = JSON.parse(text) as Manifest;
    const input = m.tokens.input + m.tokens.cacheCreation + m.tokens.cacheRead;
    const commands = m.reelCommands
      .map((c) => c.args[0] ?? "")
      .reduce<Record<string, number>>((all, name) => {
        all[name] = (all[name] ?? 0) + 1;
        return all;
      }, {});
    const codes = [...new Set(m.final.check.findings.map((f) => f.code))].join(", ");
    const source = await authored(join(runs, pass, prompt));
    rows.push([
      m.pass,
      m.prompt,
      `${(m.wallSeconds / 60).toFixed(1)}${m.timedOut ? " (timed out)" : ""}`,
      `${(input / 1000).toFixed(0)}k`,
      `${(m.tokens.output / 1000).toFixed(1)}k`,
      m.costUsd === null ? "–" : `$${m.costUsd.toFixed(2)}`,
      String(m.toolCalls),
      `${m.failedToolCalls.length}`,
      Object.entries(commands)
        .map(([name, n]) => `${name} ${n}`)
        .join(", ") || "–",
      `${m.reelExit1}/${m.reelExit2}`,
      m.skillFilesRead.join(", ") || "–",
      `${m.final.check.errors}/${m.final.check.warnings}/${m.final.check.infos}${codes ? ` (${codes})` : ""}`,
      m.final.render.ok ? "yes" : "no",
      m.stillShare === undefined || m.stillShare === null
        ? "–"
        : `${Math.round(m.stillShare * 100)}%`,
      /\bappear\(/.test(source) ? "yes" : "no",
      /\benter=\{/.test(source) ? "yes" : "no",
    ]);
  }
}

const header = [
  "pass",
  "prompt",
  "min",
  "input tok",
  "output tok",
  "cost",
  "tool calls",
  "failed calls",
  "reel commands",
  "reel exit 1/2",
  "skill files read",
  "final E/W/I",
  "MP4",
  "still",
  "appear",
  "enter",
];
const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
console.log([line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n"));
