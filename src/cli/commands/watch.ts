import { defaultWorkers } from "../../browser/pool.ts";
import { formatFinding } from "../../checks/findings.ts";
import { locateModule } from "../../project/config.ts";
import { watch as watchProject, type WatchLine } from "../../watch/watch.ts";
import { defineCommand, parseNumber } from "../command.ts";

export const watch = defineCommand({
  name: "watch",
  usage: "reel watch [dir] [--port <n>] [--workers <n>] [--json]",
  summary: "Serve the live viewer and re-check each module whose files change, until interrupted.",
  options: {
    port: { type: "string" },
    workers: { type: "string" },
  },
  maxPositionals: 1,
  handlesSignals: true,
  async run({ positionals, values }, json) {
    const ref = await locateModule(positionals[0] ?? ".");
    const stop = new AbortController();
    // The terminal closing sends SIGHUP; every way out closes the browsers,
    // the watcher and a running draft render before the process ends.
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    const onSignal = () => stop.abort();
    for (const signal of signals) process.on(signal, onSignal);
    // The reader of the lines went away (an agent's process ended): nobody
    // is watching, so the browsers and the port go too.
    process.stdout.on("error", onSignal);
    try {
      await watchProject(ref, {
        workers:
          values.workers === undefined
            ? Math.min(4, defaultWorkers())
            : parseNumber("workers", values.workers, { integer: true, min: 1 }),
        ...(values.port === undefined
          ? {}
          : { port: parseNumber("port", values.port, { integer: true, min: 0 }) }),
        print: (line) => console.log(json ? JSON.stringify(named(line)) : text(line)),
        signal: stop.signal,
      });
    } finally {
      for (const signal of signals) process.off(signal, onSignal);
    }
    return { json: undefined, text: "", findings: [], streamed: true };
  },
});

/** The line as printed: the root module is `.`, as in every other command's output. */
function named(line: WatchLine): WatchLine {
  return "module" in line && line.module === "" ? { ...line, module: "." } : line;
}

function text(line: WatchLine): string {
  if ("viewer" in line) return `viewer: ${line.viewer}`;
  if ("error" in line) return `reel: ${line.error}`;
  const name = line.module === "" ? "." : line.module;
  const head = `${line.phase} ${name}: ${line.findings.length === 0 ? "no findings" : `${line.findings.length} finding${line.findings.length === 1 ? "" : "s"}`}`;
  return [head, ...line.findings.map(formatFinding)].join("\n");
}
