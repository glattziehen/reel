import type { BrowserContext, BrowserContextOptions } from "playwright";
import type { Finding } from "../checks/findings.ts";

/**
 * Chromium flags that keep every connection on the server's own host and
 * port. Request interception misses some traffic, such as a worker's
 * WebSocket; this backstop sends everything else to a proxy address that
 * refuses connections, so it fails without being observed. `<-loopback>`
 * removes Chromium's implicit proxy bypass for loopback addresses.
 */
export function networkLaunchArgs(origin: string): string[] {
  return [
    "--proxy-server=http://0.0.0.0:1",
    `--proxy-bypass-list=<-loopback>;${new URL(origin).host}`,
    // WebRTC can send UDP around a proxy.
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ];
}

/** A service worker could answer requests from outside the project. */
export const networkContextOptions: BrowserContextOptions = { serviceWorkers: "block" };

/**
 * Aborts every HTTP request and WebSocket that leaves `origin` and reports
 * each one as a `network_request_blocked` finding.
 */
export async function blockExternalRequests(
  context: BrowserContext,
  origin: string,
  report: (finding: Finding) => void,
): Promise<void> {
  const host = new URL(origin).host;
  const blocked = (url: string): Finding => ({
    code: "network_request_blocked",
    severity: "error",
    message: `blocked a request to ${url}; renders may only load files from the project`,
    fix: "download the file into the project (assets/ or vendor/) and reference it by a relative path",
  });
  await context.route(
    (url) => url.host !== host,
    async (route) => {
      report(blocked(route.request().url()));
      await route.abort("blockedbyclient");
    },
  );
  // Must be in place before the page exists: WebSockets bypass `route`.
  await context.routeWebSocket(
    (url) => url.host !== host,
    async (socket) => {
      report(blocked(socket.url()));
      await socket.close();
    },
  );
}
