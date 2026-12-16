// Background drafts for playback: each chunk of a video (`./inputs.ts`)
// rendered as a half-resolution draft, in batches that one browser pool
// draws (`src/render/draft-chunks.ts`), most wanted first. A draft is filed under a key of everything it depends on: the
// chunk's frames, the clips in it, and the size and modification time of
// each input file. A save changes a key, so the chunk is stale at once and
// the viewer plays it live until its new draft is in.
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { cliPath } from "../assets.ts";
import { realDirectory, videoNamed } from "../project/config.ts";
import { renderDraftChunks, type DraftChunk } from "../render/draft-chunks.ts";
import { CHUNKS_PATH, type ChunkState, type ChunksRequest } from "../viewer/protocol.ts";
import { planChunks } from "./inputs.ts";

export const CHUNKS_DIR = ".reel/cache/drafts/chunks";

/** A chunk as planned now: its key, and the input stamps that made it. */
type Keyed = { first: number; end: number; key: string; stamps: string };

/** What the viewer last said of a video. */
export type View = Omit<ChunksRequest, "project" | "video">;

type VideoState = View & {
  chunks: Keyed[];
  /** Keys new in the last plan: the chunks an edit just made stale render next. */
  fresh: Set<string>;
  /** When the viewer last sent it: the most recent video renders first. */
  seen: number;
};

/** The pool rendering: the chunks it may draw, and those it is drawing, by key, with when each was taken. */
type Job = {
  video: string;
  chunks: Map<string, Keyed>;
  taken: Map<string, number>;
  workers: number;
  abort: AbortController;
  started: number;
  booted: boolean;
};

export class Drafts {
  private readonly videos = new Map<string, VideoState>();
  private readonly failed = new Set<string>();
  /** Keys with a draft on disk. */
  private ready = new Set<string>();
  private job: Job | undefined;
  /** Settles once the last render has ended and cleaned up. */
  private ended: Promise<void> = Promise.resolve();
  private planning = Promise.resolve();
  /**
   * Seconds a pool takes to boot, and video seconds it draws per second
   * once booted, from the last chunks: how far ahead of a playing playhead
   * a draft can be in time.
   */
  private startup = 2;
  private speed = 1;
  /** Counts saves, so a plan that a save overtook is dropped. */
  private revision = 0;
  private restart: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(
    private readonly root: string,
    /** Hears each video's chunks whenever their states change. */
    private readonly send: (video: string, chunks: ChunkState[]) => void,
  ) {}

  /** The viewer of `video` placed its clips, moved its playhead or chose a draft size. */
  view(video: string, view: View): Promise<void> {
    const state = this.videos.get(video);
    this.videos.set(video, {
      ...view,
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
    this.job?.abort.abort();
    // Invalidate immediately, but let the live update paint before starting
    // Chromium. A burst of saves needs only one new pool.
    clearTimeout(this.restart);
    this.restart = setTimeout(() => {
      this.restart = undefined;
      void this.plan([]);
    }, 120);
    return this.plan([...this.videos.keys()]);
  }

  /** The draft file for `key`, if rendered; `undefined` for a name that is not a key. */
  async file(name: string): Promise<string | undefined> {
    if (!/^[0-9a-f]{40}\.mp4$/.test(name)) return undefined;
    return join(await realDirectory(this.root, CHUNKS_DIR), name);
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.restart);
    this.job?.abort.abort();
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
        const chunks = await keyed(this.root, name, state).catch(() => []);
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
          if (this.job?.taken.has(key)) return { first, end, state: "rendering" };
          return { first, end, state: this.failed.has(key) ? "failed" : "stale" };
        }),
      );
    }
  }

  /**
   * Keeps a pool drawing the most wanted chunks without a draft. It stops
   * after a save, whose code its pages do not run, or once a chunk it is
   * drawing is wanted no more.
   */
  private next(): void {
    const wanted = this.queue();
    const running = this.job;
    if (running !== undefined) {
      const keys = new Set(wanted.map((one) => one.chunk.key));
      const drawing = [...running.taken.keys()];
      if (drawing.some((key) => !keys.has(key))) {
        running.abort.abort();
      }
      return;
    }
    const video = wanted[0]?.video;
    if (video === undefined || this.closed || this.restart !== undefined) return;
    const chunks = wanted.filter((one) => one.video === video).map((one) => one.chunk);
    // Taken before the first await, so one pool runs at a time.
    const job: Job = {
      video,
      chunks: new Map(chunks.map((chunk) => [chunk.key, chunk])),
      taken: new Map(),
      workers: Math.min(chunks.length, Math.max(1, Math.floor(availableParallelism() / 2))),
      abort: new AbortController(),
      started: performance.now(),
      booted: false,
    };
    this.job = job;
    const done = this.render(job).catch(() => {
      if (job.abort.signal.aborted) return;
      for (const key of job.chunks.keys()) if (!this.ready.has(key)) this.failed.add(key);
    });
    this.ended = done.then(() => {
      this.job = undefined;
      if (!this.closed) void this.plan([]);
    });
  }

  /** The most wanted chunk of `job` that no worker draws yet. */
  private take(job: Job): Keyed | undefined {
    if (job.abort.signal.aborted) return undefined;
    // The first take comes once the pool has booted.
    if (!job.booted) {
      job.booted = true;
      this.startup = (this.startup + (performance.now() - job.started) / 1000) / 2;
    }
    const next = this.queue().find(
      ({ video, chunk }) =>
        video === job.video && job.chunks.has(chunk.key) && !job.taken.has(chunk.key),
    );
    if (next === undefined) return undefined;
    job.taken.set(next.chunk.key, performance.now());
    this.publish();
    return next.chunk;
  }

  /**
   * Chunks without a draft, most wanted first: the latest video's, from its
   * playhead on. Paused: the chunk under the playhead, then the ones an edit
   * changed. Playing: the next chunk whose draft can be in before the
   * playhead reaches it; the rest after, the one under the playhead last.
   */
  private queue(): { video: string; chunk: Keyed }[] {
    const queue: { video: string; chunk: Keyed; rank: number[] }[] = [];
    const now = performance.now();
    for (const [video, state] of this.videos) {
      const { frames, fps } = state.layout;
      // The playhead as it is now: the viewer says where only on entering a chunk.
      const at = state.playing
        ? Math.min(frames - 1, state.at + ((now - state.seen) / 1000) * fps)
        : state.at;
      for (const chunk of state.chunks) {
        if (this.failed.has(chunk.key) || this.ready.has(chunk.key)) continue;
        const under = chunk.first <= at && at < chunk.end;
        // From the playhead on, wrapping round to the start.
        const ahead = (chunk.first - at + frames) % frames;
        let place: number;
        if (!state.playing) place = under ? 0 : state.fresh.has(chunk.key) ? 1 : 2;
        else if (under) place = 3;
        else {
          // Frames the playhead moves before this chunk could be written: a pool boots first.
          const boot = this.job === undefined ? this.startup : 0;
          const late = (boot + (chunk.end - chunk.first) / fps / this.speed) * fps;
          place = ahead >= late ? 0 : 2;
        }
        queue.push({ video, chunk, rank: [-state.seen, place, ahead] });
      }
    }
    return queue.sort((a, b) => compare(a.rank, b.rank));
  }

  private async render(job: Job): Promise<void> {
    const dir = await realDirectory(this.root, CHUNKS_DIR);
    const work = await mkdtemp(join(dir, "render-"));
    const path = (chunk: Keyed) => ({ ...chunk, path: join(work, `${chunk.key}.mp4`) });
    // One chunk is filed at a time, in the order written.
    let filing = Promise.resolve();
    try {
      await renderDraftChunks(this.root, {
        video: job.video,
        scale: this.videos.get(job.video)?.scale ?? 0.5,
        workers: job.workers,
        chunks: [...job.chunks.values()].map(path),
        take: () => {
          const chunk = this.take(job);
          return chunk === undefined ? undefined : path(chunk);
        },
        signal: job.abort.signal,
        written: (chunk) => {
          filing = filing.then(() => this.store(job, chunk, dir));
        },
      });
    } finally {
      await filing.catch(() => {});
      await rm(work, { recursive: true, force: true });
      await this.prune(dir);
    }
  }

  /**
   * Files a written chunk under its key, unless a save during the render
   * may have reached it: only if every input is as it was when planned.
   */
  private async store(job: Job, chunk: DraftChunk & Keyed, dir: string): Promise<void> {
    const fps = this.videos.get(job.video)?.layout.fps ?? 30;
    // One worker's time for the chunk: workers finish together, so their gaps say nothing.
    const took = (performance.now() - job.taken.get(chunk.key)!) / 1000;
    this.speed = (this.speed + (job.workers * (chunk.end - chunk.first)) / fps / took) / 2;
    job.taken.delete(chunk.key);
    job.chunks.delete(chunk.key);
    if (await unchanged(this.root, chunk.stamps)) {
      await rename(chunk.path, join(dir, `${chunk.key}.mp4`));
      this.ready.add(chunk.key);
    }
    this.publish();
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
async function keyed(root: string, video: string, { layout, scale }: View): Promise<Keyed[]> {
  const planned = await planChunks(root, videoNamed(video).file, layout);
  // reel itself is an input: another build may draw differently.
  const reel = await stamp(cliPath);
  // Chunks share most inputs: each file is read once.
  const stamps = new Map<string, Promise<string>>();
  const stampOf = (file: string) => {
    if (!stamps.has(file)) stamps.set(file, stamp(join(root, file)));
    return stamps.get(file)!;
  };
  return Promise.all(
    planned.map(async ({ first, end, clips, inputs }) => {
      const stamps = JSON.stringify(
        await Promise.all(inputs.map(async (file) => [file, await stampOf(file)])),
      );
      const { width, height, fps } = layout;
      const key = createHash("sha1")
        .update(JSON.stringify({ reel, video, width, height, fps, scale, first, end, clips }))
        .update(stamps)
        .digest("hex");
      return { first, end, key, stamps };
    }),
  );
}

/** Whether every input `stamps` lists is as it was. */
async function unchanged(root: string, stamps: string): Promise<boolean> {
  const listed = JSON.parse(stamps) as [string, string][];
  const now = await Promise.all(listed.map(([file]) => stamp(join(root, file))));
  return now.every((one, i) => one === listed[i]![1]);
}

async function stamp(path: string): Promise<string> {
  const info = await stat(path).catch(() => undefined);
  return info === undefined ? "missing" : `${info.size}:${info.mtimeMs}`;
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}
