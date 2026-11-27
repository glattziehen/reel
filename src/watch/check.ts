import { chromium, type Browser } from "playwright";
import type { Server } from "../browser/server.ts";
import { chromiumArgs } from "../browser/session.ts";
import { sweepModule, type FrameCheck } from "../checks/check.ts";
import type { Finding } from "../checks/findings.ts";
import { lintModule } from "../checks/lint/index.ts";
import type { ModuleRef } from "../project/config.ts";

/** `fast`: findings without pixel capture, first; `pixels`: the sweep's, once it finishes. */
export type Phase = "fast" | "pixels";

/**
 * What `reel watch` needs from the checks: check one module alone and report
 * its findings in the two phases, `fast` first, each once.
 */
export type Checker = {
  /**
   * Checks module `module` (project-relative) as `reel check` does, times in
   * its own seconds. Resolves once both phases are reported, or early,
   * reporting nothing more, once `signal` aborts.
   */
  check(
    module: string,
    report: (phase: Phase, findings: Finding[]) => void,
    signal: AbortSignal,
  ): Promise<void>;
  close(): Promise<void>;
};

/** A sweep check as watch runs it. */
export type WatchCheck = {
  check: FrameCheck;
  /**
   * Whether it reads the frame's pixels (`Frame.png`). One that only probes
   * geometry belongs in `fast`. Until the sweep can run without captures,
   * every check runs in the `pixels` sweep and reports there.
   */
  needsCapture: boolean;
};

/**
 * `reel check` split in its two phases. `fast` is `reel lint`: no browser,
 * milliseconds. `pixels` is the sweep with `checks` (determinism always) and
 * what the pages report, in `workers` Chromium processes that stay open
 * between checks, so a check pays for page loads, not browser start-up.
 * Checks that only measure geometry belong in `fast` (see `WatchCheck`).
 */
export async function projectChecker(
  server: Server,
  ref: () => ModuleRef,
  options: { workers: number; checks: WatchCheck[] },
): Promise<Checker> {
  const launch = () => chromium.launch({ args: chromiumArgs(server, 1) });
  const browsers: Browser[] = await Promise.all(Array.from({ length: options.workers }, launch));
  return {
    async check(module, report, signal) {
      const moduleRef = { ...ref(), module };
      const lint = await lintModule(moduleRef);
      if (signal.aborted) return;
      report("fast", lint);
      // A browser that crashed is replaced rather than failing every later check.
      await Promise.all(
        browsers.map(async (browser, i) => {
          if (!browser.isConnected()) browsers[i] = await launch();
        }),
      );
      try {
        const result = await sweepModule(
          moduleRef,
          { workers: browsers.length, signal },
          options.checks.map((one) => one.check),
          lint,
          { server, browsers },
        );
        // The sweep repeats lint first, and drops boot failures lint already has.
        if (!signal.aborted) report("pixels", result.findings.slice(lint.length));
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    },
    async close() {
      await Promise.all(browsers.map((browser) => browser.close()));
    },
  };
}
