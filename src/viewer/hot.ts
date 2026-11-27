// The viewer's side of the WebSocket `reel watch` pushes on: findings as
// checks finish, and changed modules, which the open page re-mounts in place
// (`ReelPage.update`) instead of reloading.
import type { ViewerMessage } from "../watch/viewer.ts";
import { SOCKET_PATH } from "../runtime/protocol.ts";

export type Handlers = {
  message(message: ViewerMessage): void;
  /** Connected or not; `reel watch` may have stopped. */
  status(connected: boolean): void;
};

/**
 * Connects, and reconnects after a drop with a growing delay. A server that
 * comes back on the same port has new state, so the page reloads then.
 */
export function connect(handlers: Handlers): void {
  let delay = 250;
  let opened = false;
  const open = () => {
    const socket = new WebSocket(new URL(SOCKET_PATH, location.href.replace(/^http/, "ws")));
    socket.addEventListener("open", () => {
      if (opened) location.reload();
      opened = true;
      delay = 250;
      handlers.status(true);
    });
    socket.addEventListener("message", (event) => {
      handlers.message(JSON.parse(event.data as string) as ViewerMessage);
    });
    socket.addEventListener("close", () => {
      handlers.status(false);
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 5000);
    });
  };
  open();
}

/**
 * Runs updates one after another, merging those that arrive while one runs:
 * a burst of saves costs one re-mount per module, of the latest files.
 */
export class UpdateQueue {
  private pending: { modules: Set<string>; version: number } | undefined;
  private running: Promise<void> | undefined;

  constructor(private readonly apply: (modules: string[], version: number) => Promise<void>) {}

  push(modules: string[], version: number): void {
    const merged = new Set([...(this.pending?.modules ?? []), ...modules]);
    this.pending = { modules: merged, version };
    this.running ??= this.drain().finally(() => (this.running = undefined));
  }

  private async drain(): Promise<void> {
    while (this.pending !== undefined) {
      const { modules, version } = this.pending;
      this.pending = undefined;
      await this.apply([...modules], version);
    }
  }
}
