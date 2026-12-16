// Background drafts for playback: each chunk of a video (`./inputs.ts`)
// rendered as a half-resolution draft, one at a time, nearest the playhead
// first. A draft is filed under a key of everything it depends on: the
// chunk's frames, the clips in it, and the size and modification time of
// each input file. A save changes a key, so the chunk is stale at once and
// the viewer plays it live until its new draft is in.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { setPriority } from "node:os";
import { join } from "node:path";
import { cliPath } from "../assets.ts";
import { realDirectory, videoNamed } from "../project/config.ts";
import { CHUNKS_PATH, type ChunkState } from "../viewer/protocol.ts";
import { planChunks, type Layout } from "./inputs.ts";

export const CHUNKS_DIR = ".reel/cache/drafts/chunks";

/** A chunk as planned now: its key, and the input stamps that made it. */
type Keyed = { first: number; end: number; key: string; stamps: string };

type VideoState = {
  layout: Layout;
  /** The playhead, a frame: the chunk under it renders first. */
  at: number;
  chunks: Keyed[];
  /** Keys new in the last plan: the chunks an edit just made stale render next. */
  fresh: Set<string>;
  /** When the viewer last sent it: the most recent video renders first. */
  seen: number;
};

/** The render running; `child` once spawned. */
type Job = { video: string; chunk: Keyed; child?: ChildProcess; cancelled: boolean };

export class Drafts {
  private readonly videos = new Map<string, VideoState>();
  private readonly failed = new Set<string>();
  /** Keys with a draft on disk. */
  private ready = new Set<string>();
  private job: Job | undefined;
  /** Settles once the last render has ended and cleaned up. */
  private ended: Promise<void> = Promise.resolve();
  private planning = Promise.resolve();
  /** Counts saves, so a plan that a save overtook is dropped. */
  private revision = 0;
  private closed = false;

  constructor(
    private readonly root: string,
    /** Hears each video's chunks whenever their states change. */
    private readonly send: (video: string, chunks: ChunkState[]) => void,
  ) {}

  /** The viewer's page of `video` placed its clips as `layout`, its playhead at `at`. */
  layout(video: string, layout: Layout, at: number): Promise<void> {
    const state = this.videos.get(video);
    this.videos.set(video, {
      layout,
      at,
      chunks: state?.chunks ?? [],
      fresh: state?.fresh ?? new Set(),
      seen: performance.now(),
    });
    return this.plan([video]);
  }

  /**
   * A project file changed: every video is planned again. A plan already
   * running read the files before the change, so it publishes nothing; and
   * a render that failed may succeed now.
   */
  changed(): Promise<void> {
    this.revision++;
    this.failed.clear();
    return this.plan([...this.videos.keys()]);
  }

  /** The draft file for `key`, if rendered; `undefined` for a name that is not a key. */
  async file(name: string): Promise<string | undefined> {
    if (!/^[0-9a-f]{40}\.mp4$/.test(name)) return undefined;
    return join(await realDirectory(this.root, CHUNKS_DIR), name);
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.job !== undefined) this.cancel(this.job);
    await this.ended;
  }

  /** Plans `names` again, one plan at a time, then publishes and renders. */
  private plan(names: string[]): Promise<void> {
    const planned = this.planning.then(async () => {
      const revision = this.revision;
      for (const name of names) {
        const state = this.videos.get(name);
        if (state === undefined) continue;
        // A layout the files cannot be planned from shows live.
        const chunks = await keyed(this.root, name, state.layout).catch(() => []);
        const keys = new Set(chunks.map((one) => one.key));
        const before = new Set(state.chunks.map((chunk) => chunk.key));
        // An edit's chunks keep their place in the queue until rendered.
        state.fresh = new Set([
          ...[...state.fresh].filter((key) => keys.has(key)),
          ...[...keys].filter((key) => !before.has(key)),
        ]);
        state.chunks = chunks;
      }
      const dir = await realDirectory(this.root, CHUNKS_DIR);
      this.ready = new Set(
        (await readdir(dir))
          .filter((name) => name.endsWith(".mp4"))
          .map((name) => name.slice(0, -4)),
      );
      if (revision !== this.revision) return;
      this.publish();
      this.next();
    });
    this.planning = planned.catch(() => {});
    return planned;
  }

  /** Sends every video's chunk states. */
  private publish(): void {
    for (const [video, state] of this.videos) {
      this.send(
        video,
        state.chunks.map(({ first, end, key }) => {
          if (this.ready.has(key)) return { first, end, state: "ready", url: chunkUrl(key) };
          if (this.job?.chunk.key === key) return { first, end, state: "rendering" };
          return { first, end, state: this.failed.has(key) ? "failed" : "stale" };
        }),
      );
    }
  }

  /** Keeps rendering the most wanted chunk without a draft; stops a render no chunk wants any more. */
  private next(): void {
    const wanted = this.queue();
    const running = this.job;
    if (running !== undefined) {
      if (!wanted.some((one) => one.chunk.key === running.chunk.key)) this.cancel(running);
      return;
    }
    const first = wanted[0];
    if (first === undefined || this.closed) return;
    // Taken before the first await, so one render runs at a time.
    const job: Job = { ...first, cancelled: false };
    this.job = job;
    this.publish();
    const done = this.render(job).catch(() => this.failed.add(job.chunk.key));
    this.ended = done.then(() => {
      this.job = undefined;
      if (!this.closed) void this.plan([]);
    });
  }

  private cancel(job: Job): void {
    job.cancelled = true;
    job.child?.kill("SIGTERM");
  }

  /** Chunks without a draft, most wanted first: the latest video's, from its playhead on. */
  private queue(): { video: string; chunk: Keyed }[] {
    const queue: { video: string; chunk: Keyed; rank: number[] }[] = [];
    for (const [video, state] of this.videos) {
      const { frames } = state.layout;
      for (const chunk of state.chunks) {
        if (this.failed.has(chunk.key) || this.ready.has(chunk.key)) continue;
        const under = chunk.first <= state.at && state.at < chunk.end;
        // From the playhead on, wrapping round to the start.
        const ahead = (chunk.first - state.at + frames) % frames;
        const rank = [-state.seen, under ? 0 : state.fresh.has(chunk.key) ? 1 : 2, ahead];
        queue.push({ video, chunk, rank });
      }
    }
    return queue.sort((a, b) => compare(a.rank, b.rank));
  }

  private async render(job: Job): Promise<void> {
    const { video, chunk } = job;
    const dir = await realDirectory(this.root, CHUNKS_DIR);
    const work = await mkdtemp(join(dir, "render-"));
    try {
      const output = join(work, "chunk.mp4");
      if (job.cancelled) return;
      const range = `${chunk.first}-${chunk.end - 1}`;
      const child = spawn(
        process.execPath,
        [cliPath, "render", "--draft", "--video", video, "--range", range, "-o", output, "--json"],
        { cwd: this.root, stdio: "ignore" },
      );
      job.child = child;
      // Behind the viewer and the user's editor, which must stay quick.
      if (child.pid !== undefined) setPriority(child.pid, 10);
      const code = await new Promise<number | null>((done) => child.once("close", done));
      if (job.cancelled) return;
      // A save during the render may have reached it: the draft is kept only
      // if every input is as it was when the render started.
      const state = this.videos.get(video);
      const now = state === undefined ? [] : await keyed(this.root, video, state.layout);
      if (code !== 0) this.failed.add(chunk.key);
      else if (now.find((one) => one.key === chunk.key)?.stamps === chunk.stamps) {
        await rename(output, join(dir, `${chunk.key}.mp4`));
        await this.prune(dir);
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  /** Removes drafts no chunk of any video has now. */
  private async prune(dir: string): Promise<void> {
    const keep = new Set(
      [...this.videos.values()].flatMap((state) => state.chunks.map((one) => `${one.key}.mp4`)),
    );
    for (const name of await readdir(dir)) {
      if (name.endsWith(".mp4") && !keep.has(name)) {
        await rm(join(dir, name), { force: true });
      }
    }
  }
}

const chunkUrl = (key: string) => `${CHUNKS_PATH}${key}.mp4`;

/** Each chunk of `video` with its key, from its inputs' sizes and modification times. */
async function keyed(root: string, video: string, layout: Layout): Promise<Keyed[]> {
  const planned = await planChunks(root, videoNamed(video).file, layout);
  // reel itself is an input: another build may draw differently.
  const reel = await stamp(cliPath);
  return Promise.all(
    planned.map(async ({ first, end, clips, inputs }) => {
      const stamps = JSON.stringify(
        await Promise.all(inputs.map(async (file) => [file, await stamp(join(root, file))])),
      );
      const { width, height, fps } = layout;
      const key = createHash("sha1")
        .update(JSON.stringify({ reel, video, width, height, fps, first, end, clips }))
        .update(stamps)
        .digest("hex");
      return { first, end, key, stamps };
    }),
  );
}

async function stamp(path: string): Promise<string> {
  const info = await stat(path).catch(() => undefined);
  return info === undefined ? "missing" : `${info.size}:${info.mtimeMs}`;
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}
