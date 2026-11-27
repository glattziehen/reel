// The live viewer `reel watch` serves: the composition running in the
// user's browser, a transport and timeline, the agent's findings, and draft
// renders. No framework: a handful of elements updated by hand loads at once.
import css from "./viewer.css?inline";
import type { Finding } from "../checks/findings.ts";
import type { ModuleInfo, ReelPage } from "../runtime/index.ts";
import { RENDER_PATH } from "../runtime/protocol.ts";
import type { Batch, RenderReply, ViewerBoot, ViewerMessage } from "../watch/viewer.ts";
import { Soundtrack } from "./audio.ts";
import { FindingsPanel, seconds, type Listed } from "./findings.ts";
import { connect, UpdateQueue } from "./hot.ts";
import { isWithin, leafAt, mountAt } from "./mounts.ts";
import { Player } from "./player.ts";
import { el, Stage, type Box } from "./stage.ts";
import { Timeline } from "./timeline.ts";

const boot = JSON.parse(document.getElementById("viewer-boot")!.textContent!) as ViewerBoot;
const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const hash = new URLSearchParams(location.hash.slice(1));
let shown = hash.get("module") ?? boot.watched;
let page: ReelPage | undefined;
let modules: string[] = [];
let batches: Batch[] = [];
let checking: string[] = [];
/** Modules that do not mount, by path: the boot's failure, or an update's. */
const broken = new Map<string, Finding>();
/** What the viewer saw after the page built: page errors, seek failures, blocked requests. */
let seen: Finding[] = [];

// Layout.
const picker = el("select", "picker");
picker.title = "Module to preview alone";
const status = el("span", "status", "connecting…");
const copy = el("button", "button", "Copy reference");
copy.title = "Copy the time and the module showing, for feedback to the agent";
const header = el("header", "bar");
header.append(el("span", "brand", "reel"), picker, status, el("span", "spacer"), copy);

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
const sound = new Soundtrack(sounds);
const stage = new Stage(
  boot.width,
  boot.height,
  () => {},
  (error, t) => {
    player.pause();
    const finding = findingOf(error);
    seen.push({ ...finding, time: [t, t] });
    renderFindings();
  },
);
const player = new Player(
  boot.fps,
  stage,
  sound,
  (playing) => page?.setPlaying(playing),
  () => changed(),
);
stageArea.append(stage.element, errorCard, draft);

const panel = new FindingsPanel(select);
const main = el("main", "main");
main.append(stageArea, panel.element);

const play = el("button", "button play", "Play");
play.title = "Play or pause (space)";
const time = el("span", "time");
const exact = el("input");
exact.type = "checkbox";
const exactLabel = el("label", "toggle");
exactLabel.title = "Show every frame in turn instead of keeping real time";
exactLabel.append(exact, " Frame-exact");
const render = el("button", "button", "Draft render");
render.title = "Render the shown module with reel render --draft and play the MP4";
const controls = el("div", "controls");
controls.append(play, time, exactLabel, el("span", "spacer"), render);
const timeline = new Timeline((t) => player.seek(t));
const footer = el("footer", "transport");
footer.append(controls, timeline.element);

const app = el("div", "app");
app.append(header, main, footer);
document.body.append(app, sounds);

// Behaviour.
play.addEventListener("click", () => player.toggle());
exact.addEventListener("change", () => player.setExact(exact.checked));
picker.addEventListener("change", () => void show(picker.value, 0));
copy.addEventListener("click", () => void copyReference());
render.addEventListener("click", () => void draftRender());
draftClose.addEventListener("click", closeDraft);
document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (target.closest("input, select, textarea, video")) return;
  const fps = boot.fps;
  if (event.key === " ") player.toggle();
  else if (event.key === "ArrowLeft") player.step(event.shiftKey ? -fps : -1);
  else if (event.key === "ArrowRight") player.step(event.shiftKey ? fps : 1);
  else if (event.key === "Home") player.seek(0);
  else if (event.key === "End") player.seek(player.end);
  else if (event.key === "Escape") closeDraft();
  else return;
  event.preventDefault();
});

const updates = new UpdateQueue(update);
connect({
  status(connected) {
    status.textContent = connected ? "live" : "reel watch stopped";
    status.classList.toggle("off", !connected);
  },
  message,
});
// A background tab gets no animation frames, so the picture would stop while
// the sound played on past its cuts; the transport pauses instead.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) player.pause();
});
void show(shown, Number(hash.get("f") ?? 0) / boot.fps);

function message(message: ViewerMessage): void {
  switch (message.type) {
    case "modules":
      modules = message.modules;
      renderPicker();
      break;
    case "findings":
      batches = message.batches;
      checking = message.checking;
      renderFindings();
      break;
    case "update":
      updates.push(message.modules, message.version);
      break;
    case "reload":
      writeHash();
      location.reload();
      break;
  }
}

/** Loads module `path` alone in a fresh page and shows time `t`. */
async function show(path: string, t: number): Promise<void> {
  shown = path;
  player.pause();
  broken.clear();
  seen = [];
  renderPicker();
  const loaded = await stage.load(path);
  if (shown !== path) return;
  if ("findings" in loaded) {
    page = undefined;
    for (const finding of loaded.findings) broken.set(moduleOfFile(finding.file) ?? path, finding);
    refresh();
    return;
  }
  page = loaded.page;
  watchPage();
  refresh();
  player.seek(t);
}

/**
 * Re-mounts the changed modules in the open page. Without a page (the boot
 * failed) there is nothing to re-mount into, so the page loads again.
 */
async function update(changed: string[], version: number): Promise<void> {
  if (page === undefined) {
    await show(shown, player.t);
  } else {
    let failure: Finding | undefined;
    try {
      await page.update(changed, version);
    } catch (error) {
      failure = findingOf(error);
    }
    forgetReplaced(changed);
    if (failure !== undefined) {
      const owner = moduleOfFile(failure.file);
      broken.set(owner !== undefined && changed.includes(owner) ? owner : changed[0]!, failure);
    }
    refresh();
    player.seek(player.t);
    await stage.idle();
  }
  // For measurements: when the update was on screen.
  requestAnimationFrame(() => {
    document.body.dataset["updated"] = String(performance.timeOrigin + performance.now());
  });
}

/**
 * Drops what the viewer saw in the re-mounted subtrees and in modules no
 * longer mounted: their mount errors and page errors describe code that is
 * gone.
 */
function forgetReplaced(changed: string[]): void {
  const modules = page?.modules ?? [];
  const gone = (path: string | undefined) => {
    if (path === undefined) return false;
    const mounts = modules.filter((module) => module.path === path);
    return (
      mounts.length === 0 ||
      mounts.some((mount) => changed.some((root) => isWithin(modules, mount.id, root)))
    );
  };
  // Deleting the entry being visited is safe while iterating a Map.
  for (const path of broken.keys()) if (gone(path)) broken.delete(path);
  seen = seen.filter((finding) => !gone(moduleOfFile(finding.file)));
}

/** Everything that follows from the page's tree: duration, timeline, sound, findings. */
function refresh(): void {
  player.duration = page?.duration ?? 0;
  timeline.setModules(page?.modules ?? [], player.duration);
  if (page !== undefined) sound.set(page);
  errorCard.hidden = broken.size === 0;
  errorCard.replaceChildren(
    el("h3", "", page === undefined ? "The module does not build" : "A module does not mount"),
    ...[...broken.values()].map((finding) => {
      const item = el("div", "stage-error-item");
      item.append(
        el("code", "", `${finding.code} · ${finding.file ?? ""}`),
        el("p", "", finding.message),
      );
      return item;
    }),
    el("p", "hint", "Save a fix; the viewer updates without a reload."),
  );
  renderFindings();
  changed();
}

/** Page errors and blocked requests after the build, as capture would report them. */
function watchPage(): void {
  const win = stage.window;
  if (win === undefined) return;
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
      fix: "download the file into the project (assets/ or vendor/) and reference it by a relative path",
    });
  };
  for (const url of win.__reelBlocked ?? []) block(url);
  win.document.addEventListener("securitypolicyviolation", (event) => block(event.blockedURI));
  win.addEventListener("error", (event) => report(pageError(event.message)));
  win.addEventListener("unhandledrejection", (event) =>
    report(pageError(findingOf(event.reason).message)),
  );
}

function renderPicker(): void {
  const paths = modules.includes(shown) ? modules : [shown, ...modules];
  picker.replaceChildren(
    ...paths.map((path) => {
      const option = el("option", "", path === "" ? ". (root)" : path);
      option.value = path;
      option.selected = path === shown;
      return option;
    }),
  );
}

function listed(): Listed[] {
  const items: Listed[] = [];
  for (const finding of [...broken.values(), ...seen]) {
    items.push({
      key: JSON.stringify(["viewer", finding]),
      finding,
      source: "viewer",
      ...(finding.time === undefined ? {} : { at: finding.time }),
    });
  }
  // A failure the viewer shows is often also a check's; list it once.
  const own = new Set(items.map((item) => same(item.finding)));
  for (const batch of batches) {
    const offset = mountOf(batch.module)?.start;
    for (const finding of batch.findings) {
      if (own.has(same(finding))) continue;
      const at: [number, number] | undefined =
        finding.time === undefined || offset === undefined
          ? undefined
          : [finding.time[0] + offset, finding.time[1] + offset];
      items.push({
        key: JSON.stringify([batch.module, batch.phase, finding]),
        finding,
        source: `${batch.phase} check of ${batch.module === "" ? "." : batch.module}`,
        ...(at === undefined ? {} : { at }),
      });
    }
  }
  return items;
}

function same(finding: Finding): string {
  return JSON.stringify([finding.code, finding.file, finding.message]);
}

function renderFindings(): void {
  const items = listed();
  panel.render(items, checking.length > 0);
  timeline.setMarks(
    items.flatMap((item) =>
      item.at === undefined
        ? []
        : [{ t0: item.at[0], t1: item.at[1], severity: item.finding.severity }],
    ),
  );
  header.classList.toggle("checking", checking.length > 0);
}

/** Seeks to the finding and outlines its element, or its module, and its rect. */
function select(item: Listed): void {
  if (item.at !== undefined) {
    player.pause();
    player.seek(item.at[0]);
  }
  const { finding } = item;
  stage.outline(() => {
    if (page === undefined) return [];
    const targets: (Element | Box)[] = [];
    const owner = moduleOfFile(finding.file);
    // Of a module mounted twice, the copy showing at the finding's time.
    const mount = owner === undefined ? undefined : mountAt(page.modules, owner, item.at?.[0]);
    if (mount !== undefined && finding.selector !== undefined) {
      try {
        targets.push(...page.resolve(mount.id, finding.selector));
      } catch {
        // A selector this browser cannot parse outlines nothing.
      }
    } else if (mount !== undefined && mount.parentId !== null) {
      const host = page.host(mount.id);
      if (host !== undefined) targets.push(host);
    }
    // In the checked module's canvas, which a module mounted with the
    // default styles shares with the page.
    if (finding.rect !== undefined) targets.push(finding.rect);
    return targets;
  });
}

/** The first mount of module `path` in the shown tree. */
function mountOf(path: string): ModuleInfo | undefined {
  return page?.modules.find((module) => module.path === path);
}

/** The module a file belongs to: the deepest mounted, or known, module directory holding it. */
function moduleOfFile(file: string | undefined): string | undefined {
  if (file === undefined) return undefined;
  const candidates = [
    ...new Set([...(page?.modules.map((module) => module.path) ?? []), ...modules, shown]),
  ];
  return candidates
    .filter((path) => path === "" || file.startsWith(`${path}/`))
    .sort((a, b) => b.length - a.length)[0];
}

async function copyReference(): Promise<void> {
  const frameTime = player.frame / boot.fps;
  const module = page === undefined ? shown : (leafAt(page.modules, frameTime)?.path ?? shown);
  const text = `t=${seconds(frameTime)}s · ${module === "" ? "." : module}`;
  try {
    await navigator.clipboard.writeText(text);
    flash(copy, "Copied");
  } catch {
    flash(copy, text);
  }
}

async function draftRender(): Promise<void> {
  render.disabled = true;
  render.textContent = "Rendering…";
  try {
    const response = await fetch(RENDER_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ module: shown }),
    });
    const reply = (await response.json()) as RenderReply;
    if ("url" in reply) {
      player.pause();
      draftVideo.src = reply.url;
      draft.hidden = false;
      void draftVideo.play().catch(() => {});
    } else {
      seen.push(...(reply.findings ?? []));
      renderFindings();
      flash(render, reply.error);
    }
  } catch (error) {
    flash(render, `Render failed: ${findingOf(error).message}`);
  } finally {
    render.disabled = false;
    if (render.textContent === "Rendering…") render.textContent = "Draft render";
  }
}

function closeDraft(): void {
  draftVideo.pause();
  draftVideo.removeAttribute("src");
  draft.hidden = true;
}

let hashTimer: ReturnType<typeof setTimeout> | undefined;

function changed(): void {
  time.textContent = `${clock(player.t)} / ${clock(player.duration)} · f${player.frame}`;
  timeline.setTime(player.t);
  play.textContent = player.playing ? "Pause" : "Play";
  play.classList.toggle("playing", player.playing);
  clearTimeout(hashTimer);
  hashTimer = setTimeout(writeHash, 250);
}

function writeHash(): void {
  // The frame, not seconds: a rounded time can name the frame before.
  history.replaceState(null, "", `#module=${encodeURIComponent(shown)}&f=${player.frame}`);
}

function clock(t: number): string {
  const minutes = Math.floor(t / 60);
  return `${minutes}:${(t - minutes * 60).toFixed(2).padStart(5, "0")}`;
}

function flash(button: HTMLButtonElement, text: string): void {
  const label = button.dataset["label"] ?? button.textContent ?? "";
  button.dataset["label"] = label;
  button.textContent = text;
  setTimeout(() => {
    button.textContent = label;
  }, 1600);
}

/** A module's failure carries its finding; anything else becomes a `runtime_error`. */
function findingOf(error: unknown): Finding {
  const finding = (error as { finding?: Finding } | undefined)?.finding;
  if (finding !== undefined) return finding;
  return pageError(error instanceof Error ? error.message : String(error));
}

function pageError(message: string): Finding {
  return {
    code: "runtime_error",
    severity: "error",
    message: `the page threw: ${message}`,
    fix: "fix the error in the module's scene.js or scene.html",
  };
}
