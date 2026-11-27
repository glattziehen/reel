import type { BrowserContext } from "playwright";
import type { Finding } from "../checks/findings.ts";

/**
 * Aborts every request that leaves `origin` and reports each one as a
 * `network_request_blocked` finding, so renders never depend on the network.
 */
export async function blockExternalRequests(
  context: BrowserContext,
  origin: string,
  report: (finding: Finding) => void,
): Promise<void> {
  await context.route(
    (url) => url.origin !== origin,
    async (route) => {
      const url = route.request().url();
      report({
        code: "network_request_blocked",
        severity: "error",
        message: `blocked a request to ${url}; renders may only load files from the project`,
        fix: "download the file into the project (assets/ or vendor/) and reference it by a relative path",
      });
      await route.abort("blockedbyclient");
    },
  );
}
