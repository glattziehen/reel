// What the viewer shows and does, without its markup: the video in its
// stage, the transport, the server's pushes, the findings and the comments.
// The React tree renders `view` and `clock` and calls `actions` and methods.
import type { Finding } from "../checks/findings.ts";
import type { PageFinding, ReelPage } from "../runtime/index.ts";
import { Annotator } from "./annotate.ts";
import { Soundtrack } from "./audio.ts";
import { namedClips, type NamedClip } from "./clips.ts";
import { CommentStore, toPrompt, type Comment } from "./comments.ts";
import { DraftPicture } from "./drafts.ts";
import { listFindings, type Listed } from "./findings.ts";
import { Player, SPEEDS } from "./player.ts";
import {
  CHUNKS_PATH,
  DRAFT_SCALES,
  SOCKET_PATH,
  type ChunkState,
  type ChunksRequest,
  type FindingsReport,
  type ViewerMessage,
} from "./protocol.ts";
import { keyboard, type Action } from "./shortcuts.ts";
import { Stage, type Booted, type Box } from "./stage.ts";
import { Store } from "./store.ts";
import { nextTheme } from "./theme.ts";

const TOAST_MS = 5000;

/** A finding's or comment's span on the timeline: frames `first` to `last` inclusive. */
export type Mark = { first: number; last: number; severity: string };

/** The page's size and timing, once it has booted. */
export type PageSize = { width: number; height: number; fps: number };

export type Tab = "comments" | "findings";

/** A modal dialog; the viewer's keys do nothing while one is open. */
export type DialogName = "help" | "export";

export type ActionName =
  | "first"
  | "backTwo"
  | "backOne"
  | "previousFrame"
  | "play"
  | "nextFrame"
  | "forwardOne"
  | "forwardTwo"
  | "last"
  | "previousComment"
  | "nextComment"
  | "comment"
  | "copyAll"
  | "theme"
  | "help";

export type View = {
  /** Whether the server's socket closed and has not opened again. */
  disconnected: boolean;
  /** The booted page's size, kept while a later document fails. */
  size: PageSize | undefined;
  /** Pictures per second for playback; the video's fps when `undefined`. */
  rate: number | undefined;
  /** Background drafts' pixels per video pixel. */
  draftScale: number;
  /** Video seconds per second of playback: one of `SPEEDS`. */
  speed: number;
  exact: boolean;
  findings: Listed[];
  /** Whether a `reel check` has run, so no findings means it found none. */
  checked: boolean;
  /** What the error card over the stage shows; none hides it. */
  errors: Finding[];
  /** Whether the stage shows the last build that compiled, under the errors. */
  stale: boolean;
  frames: number;
  clips: NamedClip[];
  marks: Mark[];
  comments: Comment[];
  tab: Tab;
  /** A short notice under the stage, with Undo when `undo` is given. */
  toast: { text: string; undo?: () => void } | undefined;
  /** A comment to bring into view, and which of its parts takes the focus. */
  focus: { id: number; part: "jump" | "note" } | undefined;
  dialog: DialogName | undefined;
};

/** Where the transport is: changes every played frame. */
export type Clock = { frame: number; end: number; fps: number; position: number; playing: boolean };

export class Session {
  /** The project the page was served for; the server ignores a request naming another. */
  readonly project =
    document.querySelector<HTMLMetaElement>('meta[name="reel-project"]')?.content ?? "";
  readonly videos: string[];
  /** The video shown: the URL's `video`, else the project's first. */
  readonly video: string;
  readonly stage: Stage;
  readonly annotator: Annotator;
  readonly view: Store<View>;
  readonly clock = new Store<Clock>({ frame: 0, end: 0, fps: 30, position: 0, playing: false });
  /** Background drafts, as the server last reported them: they change often while drafts render. */
  readonly chunks = new Store<{ states: readonly ChunkState[] }>({ states: [] });
  readonly actions: Record<ActionName, Action>;

  private readonly player: Player;
  private readonly sound: Soundtrack;
  private readonly drafts: DraftPicture;
  private readonly store: CommentStore;
  private readonly key: (event: KeyboardEvent) => void;

  private page: ReelPage | undefined;
  /** Whether the last document in the stage failed to boot: it gets no hot updates, so a save loads it again. */
  private failedBoot = false;
  private report: FindingsReport | null = null;
  /** Why the video does not show: its boot failed, or a seek threw. */
  private broken: Finding[] = [];
  /** Modules that do not compile now: the page keeps their last version, or did not boot. */
  private build: Finding[] = [];
  /** What the viewer saw after boot: page errors and blocked requests, as capture reports them. */
  private seen: Finding[] = [];
  /** The frame to show once a page boots: from the URL at first, then the one shown before a reload. */
  private resume = Number(new URLSearchParams(location.hash.slice(1)).get("f") ?? 0) || 0;
  /**
   * The frame the stage last drew: what a comment names, not one still being
   * sought. Whole, like every frame a finding or a command names: playback at
   * another rate draws the samples between frames, which belong to the frame before.
   */
  private shownFrame = 0;
  /** The comment last focused in the list: it breaks ties when several share a frame. */
  private current: Comment | undefined;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private hashTimer: ReturnType<typeof setTimeout> | undefined;
  private layoutTimer: ReturnType<typeof setTimeout> | undefined;
  private postedAt = -1;
  private postedPlaying = false;

  constructor() {
    this.videos = (
      document.querySelector<HTMLMetaElement>('meta[name="reel-videos"]')?.content ?? ""
    )
      .split(" ")
      .filter((name) => name !== "");
    const asked = new URLSearchParams(location.search).get("video");
    this.video =
      asked !== null && this.videos.includes(asked) ? asked : (this.videos[0] ?? "video");
    const stored = Number(localStorage.getItem("reel-draft-scale"));
    const storedSpeed = Number(localStorage.getItem("reel-speed"));
    this.view = new Store<View>({
      disconnected: false,
      size: undefined,
      rate: undefined,
      draftScale: DRAFT_SCALES.includes(stored) ? stored : DRAFT_SCALES[0]!,
      speed: SPEEDS.includes(storedSpeed) ? storedSpeed : 1,
      exact: false,
      findings: [],
      checked: false,
      errors: [],
      stale: false,
      frames: 0,
      clips: [],
      marks: [],
      comments: [],
      tab: "comments",
      toast: undefined,
      focus: undefined,
      dialog: undefined,
    });

    this.sound = new Soundtrack((track) => {
      this.seen.push(unreadable(track.src, track.at));
      this.renderFindings();
    });
    this.stage = new Stage(
      this.video,
      (result) => this.booted(result),
      (frame) => {
        this.shownFrame = Math.floor(frame);
        this.annotator.shown(this.shownFrame);
      },
      (error, frame) => {
        this.player.pause();
        const finding = findingOf(error);
        const whole = Math.floor(frame);
        if (!this.broken.some((one) => one.message === finding.message)) {
          this.broken.push({ ...finding, frames: [whole, whole] });
        }
        this.refresh();
      },
    );
    this.drafts = new DraftPicture(
      this.stage.overlay("stage-drafts pointer-events-none absolute inset-0", () => {}),
    );
    this.player = new Player(
      this.stage,
      this.sound,
      this.drafts,
      (playing, speed) => this.page?.setPlaying(playing, speed),
      () => this.changed(),
    );
    this.player.setSpeed(this.view.get().speed);
    this.store = new CommentStore({
      name: this.video,
      // The Markdown's intro names the video when the project has several.
      video: () => ({
        width: this.page?.width ?? 0,
        height: this.page?.height ?? 0,
        fps: this.player.fps,
        ...(this.videos.length > 1 ? { name: this.video } : {}),
      }),
      changed: () => this.commentsChanged(),
      failed: (message) => this.notify(`Comments not saved: ${message}`),
    });
    this.annotator = new Annotator(
      {
        stage: this.stage,
        page: () => this.page,
        playing: () => this.player.playing,
        pause: () => this.player.pause(),
        frame: () => this.shownFrame,
        key: (event) => this.onKey(event),
        reveal: (comment) => this.showComment(comment, "note"),
      },
      this.store,
    );

    const { player } = this;
    const hasComments = () => this.store.comments.length > 0;
    // In the help's order: the transport, then comments, then the viewer itself.
    this.actions = {
      first: { key: "Home", alias: "gg", label: "First frame", run: () => player.seek(0) },
      backTwo: { key: "h", label: "Back two seconds", run: () => player.step(-2 * player.fps) },
      backOne: {
        key: "Shift + ArrowLeft",
        label: "Back one second",
        run: () => player.step(-player.fps),
      },
      previousFrame: { key: "ArrowLeft", label: "Previous frame", run: () => player.step(-1) },
      play: { key: " ", label: "Play or pause", run: () => player.toggle() },
      nextFrame: { key: "ArrowRight", label: "Next frame", run: () => player.step(1) },
      forwardOne: {
        key: "Shift + ArrowRight",
        label: "Forward one second",
        run: () => player.step(player.fps),
      },
      forwardTwo: {
        key: "l",
        label: "Forward two seconds",
        run: () => player.step(2 * player.fps),
      },
      last: { key: "End", alias: "G", label: "Last frame", run: () => player.seek(player.end) },
      previousComment: {
        key: "p",
        alias: "k",
        label: "Previous comment",
        run: () => this.navigate(false),
        enabled: hasComments,
      },
      nextComment: {
        key: "n",
        alias: "j",
        label: "Next comment",
        run: () => this.navigate(true),
        enabled: hasComments,
      },
      comment: {
        key: "c",
        label: "Comment on selection or frame",
        run: () => void this.annotator.commentOnSelection(),
      },
      copyAll: {
        key: "yy",
        label: "Copy all comments",
        run: () =>
          void this.copy(this.store.comments, `Copied ${countLabel(this.store.comments.length)}`),
        enabled: hasComments,
      },
      theme: {
        key: "t",
        label: "Switch theme: system, light, dark",
        run: () => this.notify(`Theme: ${nextTheme()}`),
      },
      help: { key: "?", label: "Keyboard shortcuts", run: () => this.setDialog("help") },
    };
    this.key = keyboard(Object.values(this.actions));

    document.addEventListener("keydown", (event) => this.onKey(event));
    // A background tab gets no animation frames, so the picture would stop while
    // the sound played on past its cuts; the transport pauses instead.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.player.pause();
    });
    this.connect();
    this.renderFindings();
  }

  setExact(exact: boolean): void {
    this.player.setExact(exact);
    this.view.update({ exact });
  }

  /** Review plays a scene again and again: faster, it takes less time; slower, it shows more. The sound keeps its pitch. */
  setSpeed(speed: number): void {
    localStorage.setItem("reel-speed", String(speed));
    this.player.setSpeed(speed);
    this.view.update({ speed });
  }

  /** Playback at another rate than the video's fps samples between its frames, as `reel render --fps` does. */
  setRate(rate: number | undefined): void {
    this.player.rate = rate;
    this.view.update({ rate });
  }

  /** Background drafts' size: playback shows them where ready, the live page elsewhere. */
  setDraftScale(draftScale: number): void {
    localStorage.setItem("reel-draft-scale", String(draftScale));
    this.view.update({ draftScale });
    // Drafts of the old size are not what was asked for; the server's next chunks are.
    this.drafts.drop();
    this.postLayout();
  }

  setTab(tab: Tab): void {
    this.view.update({ tab });
  }

  setDialog(dialog: DialogName | undefined): void {
    this.view.update({ dialog });
  }

  /** Scrubbing the timeline, or a comment's frame. */
  seek(frame: number): void {
    this.player.seek(frame);
  }

  /** A comment in the list took the focus. */
  focused(comment: Comment): void {
    this.current = comment;
  }

  /** Seeks to the comment's frame, paused. */
  jump(comment: Comment): void {
    this.player.pause();
    this.player.seek(comment.frame);
  }

  setNote(id: number, note: string): void {
    this.store.setNote(id, note);
  }

  /** Whether keys typed in comment `id`'s note wait to be posted. */
  typing(id: number): boolean {
    return this.store.typing(id);
  }

  async deleteComment(id: number): Promise<void> {
    const removed = await this.store.remove([id]);
    if (removed.length === 0) return;
    this.notify("Deleted the comment", () => this.store.restore(removed));
  }

  async clearComments(): Promise<void> {
    const removed = await this.store.remove(this.store.comments.map((comment) => comment.id));
    if (removed.length === 0) return;
    this.notify(`Cleared ${countLabel(removed.length)}`, () => this.store.restore(removed));
  }

  /** Copies one comment as a prompt, with its note as typed. */
  copyComment(comment: Comment): Promise<void> {
    return this.copy([comment], "Copied the comment");
  }

  /** Copies the comments as a prompt to paste into an agent. */
  private async copy(comments: Comment[], copied: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(toPrompt(comments));
      this.notify(copied);
    } catch (error) {
      // Otherwise the clipboard keeps what it had, and that is what gets pasted.
      this.notify(`Not copied: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  dismissToast(): void {
    clearTimeout(this.toastTimer);
    this.view.update({ toast: undefined });
  }

  /** Seeks to the finding's first frame and outlines its element, found by its JSX line and `rect`. */
  select(item: Listed): void {
    if (item.at !== undefined) {
      this.player.pause();
      this.player.seek(item.at[0]);
    }
    const { finding } = item;
    this.stage.outline(() => {
      const doc = this.stage.window?.document;
      if (this.page === undefined || doc === undefined) return [];
      const rect = finding.rect;
      const elements =
        finding.file === undefined || finding.line === undefined
          ? []
          : [
              ...doc.querySelectorAll(
                `[data-reel-src="${CSS.escape(`${finding.file}:${finding.line}`)}"]`,
              ),
            ].filter((element) => element.getClientRects().length > 0);
      if (rect === undefined) return elements;
      if (elements.length === 0) return [rect];
      // Elements one JSX line rendered (a list) share it; the rect tells them apart.
      const best = elements.reduce((a, b) => (overlap(b, rect) > overlap(a, rect) ? b : a));
      return [best];
    });
  }

  private notify(text: string, undo?: () => void): void {
    clearTimeout(this.toastTimer);
    this.view.update({ toast: undo === undefined ? { text } : { text, undo } });
    this.toastTimer = setTimeout(() => this.dismissToast(), TOAST_MS);
  }

  /** The viewer's keys, pressed in its document or the video's. */
  private onKey(event: KeyboardEvent): void {
    if (this.view.get().dialog !== undefined) return;
    const target = event.target as Element;
    // Esc closes a comment box from its own text field too.
    if (event.key === "Escape") {
      this.annotator.escape();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (target.closest?.("input, select, textarea, video, [contenteditable]")) return;
    // Space activates a focused comment mark, which would vanish once playing.
    if (event.key === " " && target.closest?.(".comment-mark")) return;
    this.key(event);
  }

  /** N and P: the next comment in frame order after the playhead, wrapping. */
  private navigate(forward: boolean): void {
    const { comments } = this.store;
    const frame = this.player.frame;
    // The focused comment breaks ties when several notes share the playhead's frame.
    const id = this.current?.frame === frame ? this.current.id : undefined;
    const next = forward
      ? (comments.find((c) => c.frame > frame || (c.frame === frame && (!id || c.id > id))) ??
        comments[0])
      : (comments.findLast((c) => c.frame < frame || (c.frame === frame && (!id || c.id < id))) ??
        comments.at(-1));
    if (!next) return;
    this.jump(next);
    this.showComment(next, "jump");
  }

  private showComment(comment: Comment, part: "jump" | "note"): void {
    this.current = comment;
    // A new object each time, so asking for the same comment again moves the focus again.
    this.view.update({ tab: "comments", focus: { id: comment.id, part } });
  }

  /** Pushes from the server: the findings of each `reel check`, compile errors, comments, saves. */
  private connect(): void {
    const url = new URL(SOCKET_PATH, location.href.replace(/^http/, "ws"));
    // The server sends compile errors only of the modules this video loads.
    url.searchParams.set("video", this.video);
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => {
      this.view.update({ disconnected: false });
      this.store.connected();
      // A restarted server knows nothing of the page yet.
      this.postLayout();
    });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as ViewerMessage;
      if (message.type === "findings") {
        if (message.video !== this.video) return;
        this.report = message.report;
        this.renderFindings();
      } else if (message.type === "comments") {
        this.store.receive(message.state);
      } else if (message.type === "chunks") {
        if (message.video !== this.video) return;
        this.drafts.set(message.chunks);
        this.chunks.update({ states: message.chunks });
      } else if (message.type === "build") {
        this.build = message.findings;
        this.refresh();
      } else {
        // A draft may show the file as it was; the server's next chunks say.
        this.drafts.drop();
        // A sound file changed in place: decoded again, and replayed from where the transport is.
        this.sound.reload(message.file);
        if (this.failedBoot) {
          this.failedBoot = false;
          this.stage.reload();
        }
      }
    });
    // The video's page reloads itself once the server is back, but this page
    // would miss every push after a restart: it tries again each second.
    socket.addEventListener("close", () => {
      // Saves go unheard until the server is back, so no draft can be trusted.
      this.drafts.drop();
      this.view.update({ disconnected: true });
      this.chunks.update({ states: [] });
      setTimeout(() => this.connect(), 1000);
    });
  }

  /** A document booted in the stage: the first one, or a reload the bundler asked for. */
  private booted(result: Booted): void {
    // `refresh` moves the playhead into the new page's frames.
    const frame = this.resume;
    this.player.pause();
    this.broken = [];
    this.seen = [];
    this.failedBoot = "findings" in result;
    if ("findings" in result) {
      this.page = undefined;
      this.annotator.detach();
      this.broken = [...result.findings];
      this.refresh();
      return;
    }
    this.page = result.page;
    this.watchPage(result.window);
    this.annotator.attach(result.window);
    this.page.onUpdate(() => void this.updated());
    this.refresh();
    this.player.seek(frame);
  }

  /**
   * A hot update changed the page in place: its length, clips and media are
   * read again, and the frame shown before is shown again, with CSS animations
   * and video positioned for it.
   */
  private async updated(): Promise<void> {
    this.annotator.reset();
    this.broken = [];
    // What the replaced code threw is gone with it; blocked requests may be repeated.
    this.seen = this.seen.filter((finding) => finding.code === "network_request_blocked");
    // A video that failed before this update and fails still; one whose error event came meanwhile.
    for (const video of this.stage.window?.document.querySelectorAll("video") ?? []) {
      if (video.error !== null) this.seen.push(videoUnreadable(video));
    }
    this.refresh();
    this.player.seek(this.player.frame);
    await this.stage.idle();
    // For measurements: when the update was on screen.
    requestAnimationFrame(() => {
      document.body.dataset["updated"] = String(performance.timeOrigin + performance.now());
    });
  }

  /** Everything that follows from the page: length, timeline, sound, error card, findings. */
  private refresh(): void {
    const { page, player } = this;
    if (page !== undefined) {
      player.frames = page.frames;
      player.fps = page.fps;
      this.stage.resize(page.width, page.height);
      this.sound.set(page);
      this.postLayout();
    }
    const errors = this.stageErrors();
    this.view.update({
      ...(page === undefined
        ? {}
        : { size: { width: page.width, height: page.height, fps: page.fps } }),
      frames: player.frames,
      clips: page === undefined ? [] : namedClips(page.clips, page.frames),
      errors,
      stale: page !== undefined && this.broken.length === 0,
    });
    this.renderFindings();
    this.changed();
  }

  /**
   * What the error card shows. A boot that failed because a module does not
   * compile says only that it could not load it; the compile error says why.
   */
  private stageErrors(): Finding[] {
    return this.page === undefined && this.build.length > 0
      ? this.build
      : [...this.build, ...this.broken];
  }

  /** Page errors and blocked requests after boot, as capture would report them. */
  private watchPage(win: Window): void {
    const blocked = new Set<string>();
    const report = (finding: Finding) => {
      this.seen.push(finding);
      this.renderFindings();
    };
    const block = (url: string) => {
      if (blocked.has(url)) return;
      blocked.add(url);
      report({
        code: "network_request_blocked",
        severity: "error",
        message: `blocked a request to ${url}; renders may only load files from the project`,
        fix: "download the file into the project (public/, or next to the component that imports it) and reference it from there",
      });
    };
    for (const url of win.__reelBlocked ?? []) block(url);
    win.document.addEventListener("securitypolicyviolation", (event) => block(event.blockedURI));
    win.addEventListener("error", (event) => report(pageError(event.message)));
    // A medium that fails to load or decode fires an error that does not bubble.
    win.document.addEventListener(
      "error",
      (event) => {
        const target = event.target as Element;
        if (target.localName === "video") report(videoUnreadable(target));
      },
      true,
    );
    win.addEventListener("unhandledrejection", (event) =>
      report(pageError(findingOf(event.reason).message)),
    );
  }

  private renderFindings(): void {
    // The page's own: clips cut short, media it cannot play.
    const own = [...this.stageErrors(), ...(this.page?.findings ?? []), ...this.seen];
    const findings = listFindings(own, this.report, this.page?.clips);
    this.view.update({
      findings,
      checked: this.report !== null,
      marks: [
        ...findings.flatMap((item) =>
          item.at === undefined
            ? []
            : [{ first: item.at[0], last: item.at[1], severity: item.finding.severity }],
        ),
        ...this.store.comments.map((comment) => ({
          first: comment.frame,
          last: comment.frame,
          severity: "comment",
        })),
      ],
    });
  }

  /** After any change to the comments, here or elsewhere: the list, the marks, the timeline. */
  private commentsChanged(): void {
    this.view.update({ comments: this.store.comments });
    this.annotator.redraw();
    this.renderFindings();
  }

  /** After every change of position or play state. */
  private changed(): void {
    const { frame, end, fps, position, playing } = this.player;
    this.clock.update({ frame, end, fps, position: playing ? position : frame, playing });
    if (playing) this.annotator.reset();
    if (this.page !== undefined) this.resume = frame;
    clearTimeout(this.hashTimer);
    this.hashTimer = setTimeout(() => history.replaceState(null, "", `#f=${this.resume}`), 250);
    // Background drafts render from the playhead on: the server hears where it
    // rests, and, while playing, each chunk it enters.
    clearTimeout(this.layoutTimer);
    if (playing) {
      if (!this.postedPlaying || this.chunkOf(frame) !== this.chunkOf(this.postedAt))
        this.postLayout();
    } else if (frame !== this.postedAt || this.postedPlaying)
      this.layoutTimer = setTimeout(() => this.postLayout(), 500);
  }

  private chunkOf(frame: number): number {
    return this.drafts.states.findIndex((one) => one.first <= frame && frame < one.end);
  }

  /** Tells the server how the page places its clips, and where the playhead is, for background drafts. */
  private postLayout(): void {
    if (this.page === undefined) return;
    const { width, height, fps, frames, clips, media } = this.page;
    this.postedAt = this.player.frame;
    this.postedPlaying = this.player.playing;
    const body: ChunksRequest = {
      project: this.project,
      video: this.video,
      layout: {
        width,
        height,
        fps,
        frames,
        clips,
        media: media.map(({ src, clip }) => ({ src, clip })),
      },
      at: this.postedAt,
      playing: this.postedPlaying,
      scale: this.view.get().draftScale,
    };
    // A server that is down hears it again on reconnect.
    void fetch(CHUNKS_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});
  }
}

const countLabel = (count: number) => `${count} comment${count === 1 ? "" : "s"}`;

/** How much of `rect` and `element`'s box coincide, as a share of both. */
function overlap(element: Element, rect: Box): number {
  const box = element.getBoundingClientRect();
  const w = Math.min(box.right, rect.x + rect.w) - Math.max(box.left, rect.x);
  const h = Math.min(box.bottom, rect.y + rect.h) - Math.max(box.top, rect.y);
  const shared = Math.max(0, w) * Math.max(0, h);
  return shared / (box.width * box.height + rect.w * rect.h - shared || 1);
}

/** The video's failure carries its finding; anything else becomes a `runtime_error`. */
function findingOf(error: unknown): Finding {
  const finding = (error as { finding?: PageFinding } | undefined)?.finding;
  if (finding !== undefined) return finding;
  return pageError(error instanceof Error ? error.message : String(error));
}

/** A `<video>` of the page that the browser could not load or decode, at its JSX line. */
function videoUnreadable(video: Element): Finding {
  const at = video.closest("[data-reel-src]")?.getAttribute("data-reel-src") ?? "";
  const match = /^(.*):(\d+)$/.exec(at);
  return unreadable(
    video.getAttribute("src") ?? "",
    match === null ? {} : { file: match[1]!, line: Number(match[2]) },
  );
}

/** A `<video>` or a track of the soundtrack the browser could not load or decode. */
function unreadable(src: string, at: Pick<Finding, "file" | "line">): Finding {
  return {
    code: "media_unreadable",
    severity: "error",
    ...at,
    message: `the browser could not load or decode ${src}`,
    fix: "check that the file exists at that path and is a format the browser plays (MP4 with H.264, WebM, MP3, WAV)",
  };
}

function pageError(message: string): Finding {
  return {
    code: "runtime_error",
    severity: "error",
    message: `the page threw: ${message}`,
    fix: "fix the error in the component that threw",
  };
}
