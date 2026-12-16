// The live viewer `reel preview` serves: the video running in the user's
// browser, a transport and timeline, the latest check's findings, and draft
// renders, and review comments. No framework: a handful of elements updated by hand loads at once.
import css from "./viewer.css?inline";
import type { Finding } from "../checks/findings.ts";
import type { PageFinding, ReelPage } from "../runtime/index.ts";
import { Annotator } from "./annotate.ts";
import { Soundtrack } from "./audio.ts";
import { namedClips } from "./clips.ts";
import { CommentList } from "./comment-list.ts";
import { CommentStore, type Comment } from "./comments.ts";
import { FindingsPanel, seconds, type Listed } from "./findings.ts";
import { MessageSquarePlus, Pause, Play, setLabel } from "./icons.ts";
import { Player } from "./player.ts";
import {
  RENDER_PATH,
  SOCKET_PATH,
  type FindingsReport,
  type RenderReply,
  type ViewerMessage,
} from "./protocol.ts";
import { el, Stage, type Booted, type Box } from "./stage.ts";
import { Timeline } from "./timeline.ts";

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

/** The project's videos; the URL's `video` names the one shown, else the first. */
const videos = (document.querySelector<HTMLMetaElement>('meta[name="reel-videos"]')?.content ?? "")
  .split(" ")
  .filter((name) => name !== "");
const asked = new URLSearchParams(location.search).get("video");
const video = asked !== null && videos.includes(asked) ? asked : (videos[0] ?? "video");

let page: ReelPage | undefined;
/** Whether the last document in the stage failed to boot: it gets no hot updates, so a save loads it again. */
let failedBoot = false;
let report: FindingsReport | null = null;
/** Why the video does not show: its boot failed, or a seek threw. */
let broken: Finding[] = [];
/** Modules that do not compile now: the page keeps their last version, or did not boot. */
let build: Finding[] = [];
/** What the viewer saw after boot: page errors and blocked requests, as capture reports them. */
let seen: Finding[] = [];
/** The frame to show once a page boots: from the URL at first, then the one shown before a reload. */
let resume = Number(new URLSearchParams(location.hash.slice(1)).get("f") ?? 0) || 0;

// Layout.
const status = el("span", "status", "connecting…");
const frameComment = el("button", "button frame-comment");
setLabel(frameComment, MessageSquarePlus, "Comment on frame");
frameComment.title = "Comment on the whole frame shown; or pause and click an element";
const header = el("header", "bar");
header.append(el("span", "brand", "reel"));
if (videos.length > 1) {
  // Each video loads in a page of its own: its frames, findings and comments are its own.
  const picker = el("select", "video-picker");
  picker.title = "The video shown; reel commands name it with --video";
  for (const name of videos) {
    const option = el("option", "", name);
    option.value = name;
    picker.append(option);
  }
  picker.value = video;
  picker.addEventListener("change", () => {
    location.search = `?video=${encodeURIComponent(picker.value)}`;
  });
  header.append(picker);
}
header.append(status, el("span", "spacer"), frameComment);

const stageArea = el("div", "stage-area");
const errorCard = el("div", "stage-error");
const draft = el("div", "draft");
const draftVideo = el("video", "draft-video");
draftVideo.controls = true;
const draftClose = el("button", "button draft-close", "Close draft");
draft.append(draftVideo, draftClose);
draft.hidden = true;
errorCard.hidden = true;

const sounds = el("div");
sounds.hidden = true;
const sound = new Soundtrack(sounds, (track) => {
  seen.push(unreadable(track.src, track.at));
  renderFindings();
});
/**
 * The frame the stage last drew: what a comment names, not one still being
 * sought. Whole, like every frame a finding or a command names: playback at
 * another rate draws the samples between frames, which belong to the frame before.
 */
let shownFrame = 0;
const stage = new Stage(
  video,
  booted,
  (frame) => {
    shownFrame = Math.floor(frame);
    annotator.shown(shownFrame);
  },
  (error, frame) => {
    player.pause();
    const finding = findingOf(error);
    const whole = Math.floor(frame);
    if (!broken.some((one) => one.message === finding.message)) {
      broken.push({ ...finding, frames: [whole, whole] });
    }
    refresh();
  },
);
const player = new Player(
  stage,
  sound,
  (playing) => page?.setPlaying(playing),
  () => changed(),
);
stageArea.append(stage.element, errorCard, draft);

const panel = new FindingsPanel(select, () => player.fps);
// The Markdown's intro names the video when the project has several.
const size = () => ({
  width: page?.width ?? 0,
  height: page?.height ?? 0,
  fps: player.fps,
  ...(videos.length > 1 ? { name: video } : {}),
});
const store = new CommentStore({
  name: video,
  video: size,
  changed: () => commentsChanged(),
  failed: (message) => comments.notify(`Comments not saved: ${message}`),
});
const annotator = new Annotator(
  {
    stage,
    page: () => page,
    playing: () => player.playing,
    pause: () => player.pause(),
    frame: () => shownFrame,
    key: onKey,
    reveal: (comment) => {
      showTab("comments");
      comments.focus(comment);
    },
  },
  store,
);
const comments = new CommentList(
  store,
  {
    jump: (comment: Comment) => {
      player.pause();
      player.seek(comment.frame);
    },
  },
  stageArea,
);
const findingsTab = el("button", "side-tab findings-tab", "Findings");
const commentsTab = el("button", "side-tab comments-tab");
const tabs = el("div", "side-tabs");
tabs.append(commentsTab, findingsTab);
const side = el("aside", "side");
side.append(tabs, comments.element, panel.element);
const main = el("main", "main");
main.append(stageArea, side);
showTab("comments");

const play = el("button", "button play");
setLabel(play, Play, "Play");
play.title = "Play or pause (space)";
const time = el("span", "time");
const exact = el("input");
exact.type = "checkbox";
const exactLabel = el("label", "toggle");
exactLabel.title = "Show every frame in turn instead of keeping real time";
exactLabel.append(exact, " Frame-exact");
// Playback and draft renders at another rate than the video's fps sample
// between its frames, as `reel render --fps` does.
const rate = el("select", "rate");
const videoRate = el("option", "", "Video rate");
videoRate.value = "";
rate.append(
  videoRate,
  ...[30, 60].map((one) => {
    const option = el("option", "", `${one} fps`);
    option.value = String(one);
    return option;
  }),
);
rate.title = "Pictures per second for playback and draft renders; the video's timing stays";
const rateLabel = el("label", "toggle");
rateLabel.append(rate);
const render = el("button", "button", "Draft render");
render.title = "Render the video with reel render --draft and play the MP4";
const controls = el("div", "controls");
controls.append(play, time, exactLabel, rateLabel, el("span", "spacer"), render);
const timeline = new Timeline((frame) => player.seek(frame));
const footer = el("footer", "transport");
footer.append(controls, timeline.element);

const app = el("div", "app");
app.append(header, main, footer);
document.body.append(app, sounds);

// Behaviour.
play.addEventListener("click", () => player.toggle());
exact.addEventListener("change", () => player.setExact(exact.checked));
rate.addEventListener("change", () => {
  player.rate = rate.value === "" ? undefined : Number(rate.value);
});
frameComment.addEventListener("click", () => void annotator.commentOnFrame());
findingsTab.addEventListener("click", () => showTab("findings"));
commentsTab.addEventListener("click", () => showTab("comments"));
render.addEventListener("click", () => void draftRender());
draftClose.addEventListener("click", closeDraft);
document.addEventListener("keydown", onKey);

/** The viewer's keys, pressed in its document or the video's. */
function onKey(event: KeyboardEvent): void {
  const target = event.target as Element;
  // Esc closes a comment box from its own text field too.
  if (event.key === "Escape" && annotator.escape()) return event.preventDefault();
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (target.closest?.("input, select, textarea, video")) return;
  // Space activates a focused comment mark, which would vanish once playing.
  if (event.key === " " && target.closest?.(".comment-mark")) return;
  const fps = player.fps;
  if (event.key === " ") player.toggle();
  else if (event.key === "ArrowLeft") player.step(event.shiftKey ? -fps : -1);
  else if (event.key === "ArrowRight") player.step(event.shiftKey ? fps : 1);
  else if (event.key === "Home") player.seek(0);
  else if (event.key === "End") player.seek(player.end);
  else if (event.key === "Escape") closeDraft();
  else return;
  event.preventDefault();
}
// A background tab gets no animation frames, so the picture would stop while
// the sound played on past its cuts; the transport pauses instead.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) player.pause();
});
connect();
renderFindings();

/** Pushes from the server: the findings of each `reel check`, compile errors, comments, saves. */
function connect(): void {
  const url = new URL(SOCKET_PATH, location.href.replace(/^http/, "ws"));
  // The server sends compile errors only of the modules this video loads.
  url.searchParams.set("video", video);
  const socket = new WebSocket(url);
  socket.addEventListener("open", () => {
    setStatus(true);
    store.connected();
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ViewerMessage;
    if (message.type === "findings") {
      if (message.video !== video) return;
      report = message.report;
      renderFindings();
    } else if (message.type === "comments") {
      store.receive(message.state);
    } else if (message.type === "build") {
      build = message.findings;
      refresh();
    } else if (failedBoot) {
      failedBoot = false;
      stage.reload();
    }
  });
  // The video's page reloads itself once the server is back, but this page
  // would miss every push after a restart: it tries again each second.
  socket.addEventListener("close", () => {
    setStatus(false);
    setTimeout(connect, 1000);
  });
}

function setStatus(connected: boolean): void {
  status.textContent = connected ? "live" : "reel preview stopped";
  status.classList.toggle("off", !connected);
}

/** A document booted in the stage: the first one, or a reload the bundler asked for. */
function booted(result: Booted): void {
  // `refresh` moves the playhead into the new page's frames.
  const frame = resume;
  player.pause();
  broken = [];
  seen = [];
  failedBoot = "findings" in result;
  if ("findings" in result) {
    page = undefined;
    annotator.detach();
    broken = [...result.findings];
    refresh();
    return;
  }
  page = result.page;
  watchPage(result.window);
  annotator.attach(result.window);
  page.onUpdate(updated);
  refresh();
  player.seek(frame);
}

/**
 * A hot update changed the page in place: its length, clips and media are
 * read again, and the frame shown before is shown again, with CSS animations
 * and video positioned for it.
 */
async function updated(): Promise<void> {
  annotator.reset();
  broken = [];
  // What the replaced code threw is gone with it; blocked requests may be repeated.
  seen = seen.filter((finding) => finding.code === "network_request_blocked");
  // A video that failed before this update and fails still; one whose error event came meanwhile.
  for (const video of stage.window?.document.querySelectorAll("video") ?? []) {
    if (video.error !== null) seen.push(videoUnreadable(video));
  }
  refresh();
  player.seek(player.frame);
  await stage.idle();
  // For measurements: when the update was on screen.
  requestAnimationFrame(() => {
    document.body.dataset["updated"] = String(performance.timeOrigin + performance.now());
  });
}

/** Everything that follows from the page: length, timeline, sound, error card, findings. */
function refresh(): void {
  if (page !== undefined) {
    player.frames = page.frames;
    player.fps = page.fps;
    // The video's own rate follows its fps through hot updates; 30 and 60 stay chosen.
    videoRate.textContent = `Video rate (${page.fps} fps)`;
    stage.resize(page.width, page.height);
    sound.set(page);
  }
  timeline.setClips(page === undefined ? [] : namedClips(page.clips, page.frames), player.frames);
  const errors = stageErrors();
  errorCard.hidden = errors.length === 0;
  errorCard.replaceChildren(
    el(
      "h3",
      "",
      page !== undefined && broken.length === 0
        ? "A file does not compile; the video shows its last version"
        : "The video does not show",
    ),
    ...errors.map((finding) => {
      const item = el("div", "stage-error-item");
      const where = finding.file === undefined ? "" : ` · ${finding.file}:${finding.line ?? ""}`;
      item.append(el("code", "", `${finding.code}${where}`), el("p", "", finding.message));
      return item;
    }),
    el("p", "hint", "Save a fix; the viewer updates on its own."),
  );
  renderFindings();
  changed();
}

/**
 * What the error card shows. A boot that failed because a module does not
 * compile says only that it could not load it; the compile error says why.
 */
function stageErrors(): Finding[] {
  return page === undefined && build.length > 0 ? build : [...build, ...broken];
}

/** Page errors and blocked requests after boot, as capture would report them. */
function watchPage(win: Window): void {
  const blocked = new Set<string>();
  const report = (finding: Finding) => {
    seen.push(finding);
    renderFindings();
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

function listed(): Listed[] {
  const items: Listed[] = [];
  // The page's own: clips cut short, media it cannot play.
  const pageFindings: Finding[] = page?.findings ?? [];
  for (const finding of [...stageErrors(), ...pageFindings, ...seen]) {
    items.push({
      key: JSON.stringify(["viewer", finding]),
      finding,
      source: "viewer",
      ...(finding.frames === undefined ? {} : { at: finding.frames }),
    });
  }
  // A failure the viewer shows is often also the check's; list it once.
  const own = new Set(items.map((item) => same(item.finding)));
  // A `--scene` check counts frames from that clip's first frame.
  const scene = report?.scene;
  const offset = scene === undefined ? 0 : page?.clips.find((clip) => clip.name === scene)?.start;
  for (const finding of report?.findings ?? []) {
    if (own.has(same(finding))) continue;
    const at: [number, number] | undefined =
      finding.frames === undefined || offset === undefined
        ? undefined
        : [finding.frames[0] + offset, finding.frames[1] + offset];
    items.push({
      key: JSON.stringify(["check", finding]),
      finding,
      source: scene === undefined ? "reel check" : `reel check --scene ${scene}`,
      ...(at === undefined ? {} : { at }),
    });
  }
  return items;
}

function same(finding: Finding): string {
  return JSON.stringify([finding.code, finding.file, finding.line, finding.message]);
}

function renderFindings(): void {
  const items = listed();
  panel.render(items, report !== null);
  timeline.setMarks([
    ...items.flatMap((item) =>
      item.at === undefined
        ? []
        : [{ first: item.at[0], last: item.at[1], severity: item.finding.severity }],
    ),
    ...store.open.map((comment) => ({
      first: comment.frame,
      last: comment.frame,
      severity: "comment",
    })),
  ]);
}

/** After any change to the comments, here or elsewhere: the tab, the marks, the timeline. */
function commentsChanged(): void {
  comments.render();
  commentsTab.textContent = comments.title;
  annotator.redraw();
  renderFindings();
}

function showTab(tab: "findings" | "comments"): void {
  panel.element.hidden = tab !== "findings";
  comments.element.hidden = tab !== "comments";
  findingsTab.classList.toggle("current", tab === "findings");
  commentsTab.classList.toggle("current", tab === "comments");
  commentsTab.textContent = comments.title;
}

/** Seeks to the finding's first frame and outlines its element, found by its JSX line and `rect`. */
function select(item: Listed): void {
  if (item.at !== undefined) {
    player.pause();
    player.seek(item.at[0]);
  }
  const { finding } = item;
  stage.outline(() => {
    const doc = stage.window?.document;
    if (page === undefined || doc === undefined) return [];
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

/** How much of `rect` and `element`'s box coincide, as a share of both. */
function overlap(element: Element, rect: Box): number {
  const box = element.getBoundingClientRect();
  const w = Math.min(box.right, rect.x + rect.w) - Math.max(box.left, rect.x);
  const h = Math.min(box.bottom, rect.y + rect.h) - Math.max(box.top, rect.y);
  const shared = Math.max(0, w) * Math.max(0, h);
  return shared / (box.width * box.height + rect.w * rect.h - shared || 1);
}

async function draftRender(): Promise<void> {
  render.disabled = true;
  render.textContent = "Rendering…";
  // Flashed once the label is back: `flash` restores the text it replaces.
  let failure: string | undefined;
  try {
    const query = `?video=${encodeURIComponent(video)}${player.rate === undefined ? "" : `&fps=${player.rate}`}`;
    const response = await fetch(`${RENDER_PATH}${query}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const reply = (await response.json()) as RenderReply;
    if ("url" in reply) {
      player.pause();
      draftVideo.src = reply.url;
      draft.hidden = false;
      // The draft covers the live frame a comment would name; an open box keeps its text as a draft.
      frameComment.disabled = true;
      annotator.reset();
      void draftVideo.play().catch(() => {});
    } else {
      seen.push(...(reply.findings ?? []));
      renderFindings();
      failure = reply.error;
    }
  } catch (error) {
    failure = `Render failed: ${findingOf(error).message}`;
  } finally {
    render.disabled = false;
    render.textContent = "Draft render";
    if (failure !== undefined) flash(render, failure);
  }
}

function closeDraft(): void {
  draftVideo.pause();
  draftVideo.removeAttribute("src");
  draft.hidden = true;
  frameComment.disabled = false;
}

let hashTimer: ReturnType<typeof setTimeout> | undefined;

function changed(): void {
  const { frame, fps, end } = player;
  time.textContent = `f${frame} / f${end} · ${clock(frame / fps)} / ${clock((end + 1) / fps)}`;
  timeline.setPosition(player.playing ? player.position : frame);
  // Runs every played frame; the label changes only with the state.
  if (play.classList.contains("playing") !== player.playing) {
    play.classList.toggle("playing", player.playing);
    setLabel(play, player.playing ? Pause : Play, player.playing ? "Pause" : "Play");
  }
  if (player.playing) annotator.reset();
  if (page !== undefined) resume = frame;
  clearTimeout(hashTimer);
  hashTimer = setTimeout(writeHash, 250);
}

function writeHash(): void {
  history.replaceState(null, "", `#f=${resume}`);
}

function clock(t: number): string {
  const minutes = Math.floor(t / 60);
  return `${minutes}:${seconds(t - minutes * 60).padStart(5, "0")}`;
}

function flash(button: HTMLButtonElement, text: string): void {
  const label = button.dataset["label"] ?? button.textContent ?? "";
  button.dataset["label"] = label;
  button.textContent = text;
  setTimeout(() => {
    button.textContent = label;
  }, 1600);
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
