import { chromium, type Browser } from "playwright";
import type { Server } from "../browser/server.ts";
import { chromiumArgs } from "../browser/session.ts";
import { sweepModule } from "../checks/check.ts";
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

/**
 * `reel check` split in its two phases, in `workers` Chromium processes that
 * stay open between checks, so a check pays for page loads, not browser
 * start-up. `fast` is `reel lint` (no browser, milliseconds) and then a
 * geometry sweep: the sample grid seeked and probed without captures or
 * the determinism pass, for the checks that read no pixels (layout,
 * `expect`, read time). `pixels` is the capture sweep with the rest
 * (determinism, contrast and occlusion, dead stretches) and what the pages
 * report.
 */
export async function projectChecker(
  server: Server,
  ref: () => ModuleRef,
  options: { workers: number },
): Promise<Checker> {
  const launch = () => chromium.launch({ args: chromiumArgs(server, 1) });
  const browsers: Browser[] = await Promise.all(Array.from({ length: options.workers }, launch));
  return {
    async check(module, report, signal) {
      const moduleRef = { ...ref(), module };
      const lint = await lintModule(moduleRef);
      if (signal.aborted) return;
      // A browser that crashed is replaced rather than failing every later check.
      await Promise.all(
        browsers.map(async (browser, i) => {
          if (!browser.isConnected()) browsers[i] = await launch();
        }),
      );
      const sweepPhase = async (phase: "geometry" | "pixels") => {
        const result = await sweepModule(
          moduleRef,
          { workers: browsers.length, signal, phase },
          lint,
          { server, browsers },
        );
        // The sweep repeats lint first, and drops boot failures lint already has.
        return result.findings.slice(lint.length);
      };
      try {
        const geometry = await sweepPhase("geometry");
        if (signal.aborted) return;
        report("fast", [...lint, ...geometry]);
        const pixels = await sweepPhase("pixels");
        // A boot failure is reported by both sweeps; the fast batch has it.
        const seen = new Set(geometry.map((one) => JSON.stringify(one)));
        if (!signal.aborted)
          report(
            "pixels",
            pixels.filter((one) => !seen.has(JSON.stringify(one))),
          );
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    },
    async close() {
      await Promise.all(browsers.map((browser) => browser.close()));
    },
  };
}
