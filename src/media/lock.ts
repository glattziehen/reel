// A lock file around shared state in the cache: frame extraction, `reel
// diff`'s base cache and images, and Vite's dependency cache take one, so
// concurrent runs neither repeat nor corrupt each other's work.
import { randomUUID } from "node:crypto";
import { link, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

type LockOptions = {
  /** How long to wait for another holder before giving up. */
  timeoutMs: number;
  /** A lock not refreshed for this long is stale, whoever it names. */
  staleMs?: number;
};

const STALE_MS = 30_000;

/**
 * Takes `lock`, a file naming its owner by host, pid and a random token, and
 * returns its release; `undefined` if a live holder keeps it past
 * `timeoutMs`. The holder refreshes the file's mtime until released, so a
 * lock is stale when its owner's process on this host has died, or when it
 * has not been refreshed for `staleMs`: that covers an empty file, a lock
 * from another host, and a lock naming a pid that now belongs to an
 * unrelated process.
 */
export async function tryLock(
  lock: string,
  options: LockOptions,
): Promise<(() => Promise<void>) | undefined> {
  const staleMs = options.staleMs ?? STALE_MS;
  const owner = ownerText();
  const deadline = Date.now() + options.timeoutMs;
  while (!(await take(lock, owner))) {
    if (await isStale(lock, staleMs)) await breakStale(lock, staleMs);
    else if (Date.now() > deadline) return undefined;
    else await sleep(10 + Math.random() * 20);
  }
  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(lock, now, now).catch(() => {});
  }, staleMs / 4);
  heartbeat.unref();
  return async () => {
    clearInterval(heartbeat);
    // Only this owner's lock: a stale one is never removed while its owner lives.
    if ((await readFile(lock, "utf8").catch(() => undefined)) === owner) await rm(lock);
  };
}

/**
 * Runs `work` while holding `lock` (see `tryLock`). `holder` says who holds
 * it, for the timeout error, e.g. "another reel extracting this video".
 */
export async function withLock<T>(
  lock: string,
  options: LockOptions & { holder: string },
  work: () => Promise<T>,
): Promise<T> {
  const release = await tryLock(lock, options);
  if (release === undefined) {
    throw new Error(
      `${lock} is held by ${options.holder}; if no reel process is running, delete it`,
    );
  }
  try {
    return await work();
  } finally {
    await release();
  }
}

function ownerText(): string {
  return JSON.stringify({ host: hostname(), pid: process.pid, token: randomUUID() });
}

/**
 * Creates `lock` holding `owner`, unless it exists. A link is created
 * atomically with its content, so no reader sees an empty lock.
 */
async function take(lock: string, owner: string): Promise<boolean> {
  const temporary = `${lock}.${randomUUID()}.tmp`;
  await writeFile(temporary, owner);
  try {
    await link(temporary, lock);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  } finally {
    await rm(temporary, { force: true });
  }
}

async function isStale(lock: string, staleMs: number): Promise<boolean> {
  const [text, info] = await Promise.all([
    readFile(lock, "utf8").catch(() => undefined),
    stat(lock).catch(() => undefined),
  ]);
  // Gone since: not stale, just free.
  if (text === undefined || info === undefined) return false;
  if (Date.now() - info.mtimeMs > staleMs) return true;
  let owner: { host?: unknown; pid?: unknown } = {};
  try {
    owner = JSON.parse(text) as typeof owner;
  } catch {}
  return owner.host === hostname() && typeof owner.pid === "number" && !isAlive(owner.pid);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes the stale `lock`. Contenders take turns on a second lock to break
 * it, and each checks again inside: without that, one could see the stale
 * lock, another remove it and take a fresh one, and the first remove that.
 * The second lock is held for microseconds; one left by a process that died
 * holding it is removed when it is stale in turn.
 */
async function breakStale(lock: string, staleMs: number): Promise<void> {
  const breaker = `${lock}.break`;
  if (!(await take(breaker, ownerText()))) {
    if (await isStale(breaker, staleMs)) await rm(breaker, { force: true });
    return;
  }
  try {
    if (await isStale(lock, staleMs)) await rm(lock, { force: true });
  } finally {
    await rm(breaker, { force: true });
  }
}
