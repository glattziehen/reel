import { watch as watchFiles, type FSWatcher } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { startServer } from "../browser/server.ts";
import type { Finding } from "../checks/findings.ts";
import { CONFIG_FILE, parseConfig, type ModuleRef } from "../project/config.ts";
import { projectChecker, type Checker } from "./check.ts";
import { affected, buildIndex, type DepIndex } from "./deps.ts";
import { createHub, type Batch } from "./viewer.ts";

/** One line of `reel watch` output: the viewer's URL first, then batches; `error` when a save cannot be used. */
export type WatchLine = { viewer: string } | Batch | { error: string };

export type WatchOptions = {
  /** Chromium processes kept open for the checks' sweeps. */
  workers: number;
  /** Loopback port for the viewer; default a free one. */
  port?: number;
  print(line: WatchLine): void;
  /** Ends the watch: everything it started is closed before `watch` resolves. */
  signal: AbortSignal;
};

// Editors save in several steps (write a temporary file, rename, touch);
// changes closer together than this are one save.
const QUIET_MS = 30;

// Never module sources: reel's own output, version control, packages.
const IGNORED = /^(?:\.reel|\.git|node_modules)(?:\/|$)/;

/**
 * `reel watch`: serves the viewer, checks the watched module once, then on
 * every save re-checks each module whose files changed, on its own, and
 * pushes the change to open viewers. Resolves once `options.signal` aborts
 * and everything is closed.
 */
export async function watch(start: ModuleRef, options: WatchOptions): Promise<void> {
  // One object, so the server and the checks see a reloaded reel.json.
  const ref: ModuleRef = { ...start };
  const current = () => ref;
  const hub = await createHub(current);
  const server = await startServer(ref, {
    handle: hub.handle,
    upgrade: hub.upgrade,
    ...(options.port === undefined ? {} : { port: options.port }),
  });
  hub.attach(server);
  let checker: Checker | undefined;
  let watcher: FSWatcher | undefined;
  let runs: Runs | undefined;
  try {
    checker = await projectChecker(server, current, { workers: options.workers, checks: [] });
    let index: DepIndex = await buildIndex(ref.projectRoot, ref.config, ref.module);
    hub.modules(index.modules);
    options.print({ viewer: `${server.origin}/` });
    const emit = (batch: Batch) => {
      options.print(batch);
      hub.batch(batch);
    };
    runs = new Runs(checker, emit, hub.checking, (error) => options.print({ error }));
    runs.schedule(ref.module);

    const reindex = async () => {
      const before = index.modules.join("\n");
      index = await buildIndex(ref.projectRoot, ref.config, ref.module);
      if (index.modules.join("\n") !== before) hub.modules(index.modules);
    };
    const flush = async (files: string[]) => {
      const result = affected(index, files);
      if (result.reload) {
        if (files.includes(CONFIG_FILE)) {
          const path = join(ref.projectRoot, CONFIG_FILE);
          try {
            ref.config = parseConfig(await readFile(path, "utf8"), path);
          } catch (error) {
            // Mid-edit JSON: keep the last good settings until the next save.
            options.print({ error: error instanceof Error ? error.message : String(error) });
            return;
          }
        }
        hub.reload();
        await reindex();
        runs!.schedule(ref.module);
        return;
      }
      if (result.modules.length > 0) hub.update(result.modules);
      for (const module of result.modules) runs!.schedule(module);
      // After the push: the viewer must not wait for the files to be read again.
      await reindex();
    };

    let pending = new Set<string>();
    let timer: NodeJS.Timeout | undefined;
    let flushing = Promise.resolve();
    watcher = watchFiles(ref.projectRoot, { recursive: true }, (_event, filename) => {
      if (filename === null) return;
      const file = filename.split(sep).join("/");
      if (IGNORED.test(file)) return;
      pending.add(file);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const files = [...pending];
        pending = new Set();
        // One batch at a time, in order: each reads the index the one before left.
        flushing = flushing
          .then(() => flush(files))
          .catch((error: unknown) =>
            options.print({ error: error instanceof Error ? error.message : String(error) }),
          );
      }, QUIET_MS);
    });
    watcher.on("error", (error) => options.print({ error: error.message }));
    await new Promise<void>((done) => {
      if (options.signal.aborted) done();
      options.signal.addEventListener("abort", () => done(), { once: true });
    });
    clearTimeout(timer);
  } finally {
    watcher?.close();
    await runs?.close();
    await Promise.all([checker?.close(), hub.close()]);
    await server.close();
  }
}

/**
 * At most one check per module at a time. A save during a module's check
 * aborts it; the next one starts once it has stopped, so its findings never
 * interleave with the old ones.
 */
class Runs {
  private readonly running = new Map<string, AbortController>();
  private readonly done = new Set<Promise<void>>();
  private readonly again = new Set<string>();
  private closed = false;

  constructor(
    private readonly checker: Checker,
    private readonly emit: (batch: Batch) => void,
    private readonly checking: (module: string, running: boolean) => void,
    private readonly fail: (message: string) => void,
  ) {}

  schedule(module: string): void {
    const running = this.running.get(module);
    if (running === undefined) {
      this.start(module);
      return;
    }
    running.abort();
    this.again.add(module);
  }

  private start(module: string): void {
    const abort = new AbortController();
    this.running.set(module, abort);
    this.checking(module, true);
    const report = (phase: Batch["phase"], findings: Finding[]) =>
      this.emit({ module, phase, findings });
    const done: Promise<void> = this.checker
      .check(module, report, abort.signal)
      .catch((error: unknown) => this.fail(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        this.done.delete(done);
        this.running.delete(module);
        if (this.again.delete(module) && !this.closed) this.start(module);
        else this.checking(module, false);
      });
    this.done.add(done);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const abort of this.running.values()) abort.abort();
    await Promise.all(this.done);
  }
}
