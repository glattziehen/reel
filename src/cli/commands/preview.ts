import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { startServer } from "../../browser/server.ts";
import { createHub } from "../../preview/viewer.ts";
import { locateVideos } from "../../project/config.ts";
import { VIEWER_PATH } from "../../viewer/protocol.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

/**
 * A port in 24000–31999 from the project's path, so a restarted preview has
 * the same address and an open tab reconnects. Below the ports the system hands out
 * for outgoing connections and port 0 (Linux 32768–60999; macOS and Windows
 * 49152–65535), so one of those rarely holds it.
 */
export function projectPort(root: string): number {
  return 24000 + (createHash("sha256").update(root).digest().readUInt32BE(0) % 8000);
}

export const preview = defineCommand({
  usage: "reel preview [--video <name>] [--port <n>] [--json]",
  summary:
    "Serve the live viewer until interrupted; it switches between the project's videos and opens on --video.",
  options: {
    video: { type: "string" },
    port: { type: "string" },
  },
  maxPositionals: 0,
  handlesSignals: true,
  async run({ values }, json) {
    const port =
      values.port === undefined
        ? undefined
        : parseNumber("port", values.port, { integer: true, min: 0 });
    if (port !== undefined && port > 65535) {
      throw new UsageError(`--port must be at most 65535, got ${port}`);
    }
    const { root: found, videos } = await locateVideos(".", values.video);
    const root = await realpath(found);
    // Every signal closes the server before the process ends: Ctrl-C, the
    // terminal closing (SIGHUP), a kill. The one line of output is written at
    // start, so a reader that goes away later is not noticed.
    const stop = new AbortController();
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    const onSignal = () => stop.abort();
    for (const signal of signals) process.on(signal, onSignal);
    try {
      // On stderr, so `--json` stays one line of JSON.
      const hub = await createHub(root, (line) => console.error(line));
      const server = await startServer(root, {
        ...(port === undefined ? { preferPort: projectPort(root) } : { port }),
        handle: hub.handle,
        upgrade: hub.upgrade,
        errors: hub.errors,
        changed: hub.changed,
      }).catch(async (error: unknown) => {
        await hub.close();
        throw error;
      });
      hub.attach(server);
      const viewer = `${server.origin}${VIEWER_PATH}${values.video === undefined ? "" : `?video=${videos[0]!.name}`}`;
      console.log(json ? JSON.stringify({ viewer }) : `viewer: ${viewer}`);
      const usual = projectPort(root);
      if (port === undefined && new URL(server.origin).port !== String(usual)) {
        // On stderr, so `--json` stays one line of JSON.
        console.error(`port ${usual} is taken, so the viewer is on another port`);
      }
      if (!stop.signal.aborted) {
        await new Promise((done) => stop.signal.addEventListener("abort", done, { once: true }));
      }
      await hub.close();
      await server.close();
    } finally {
      for (const signal of signals) process.off(signal, onSignal);
    }
    return { json: undefined, text: "", findings: [], streamed: true };
  },
});
