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
 * Reports every HTTP request and WebSocket that leaves `origin` as a
 * `network_request_blocked` finding. The proxy backstop does the blocking:
 * such a request fails, and Playwright reports the failure, so no request
 * waits on Node. Routing every request through Node cost more CPU than the
 * whole boot of a large project and slows each extracted video frame.
 */
export function blockExternalRequests(
  context: BrowserContext,
  origin: string,
  report: (finding: Finding) => void,
): void {
  const host = new URL(origin).host;
  const external = (url: string): boolean => {
    const parsed = URL.parse(url);
    return parsed !== null && /^(?:https?|wss?):$/.test(parsed.protocol) && parsed.host !== host;
  };
  const blocked = (url: string): Finding => ({
    code: "network_request_blocked",
    severity: "error",
    message: `blocked a request to ${url}; renders may only load files from the project`,
    fix: "download the file into the project (public/, or next to the component that imports it) and reference it from there",
  });
  // Covers the page and its dedicated workers.
  context.on("requestfailed", (request) => {
    if (external(request.url())) report(blocked(request.url()));
  });
  context.on("page", (page) => {
    page.on("websocket", (socket) => {
      if (external(socket.url())) report(blocked(socket.url()));
    });
  });
}
