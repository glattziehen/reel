import { Check, Copy, Download } from "lucide-react";
import { useRef, useState } from "react";
import { UsageError } from "../../cli/parse.ts";
import {
  CODECS,
  CONTAINERS,
  DEFAULT_CODEC,
  defaultCapture,
  parseRenderFlags,
  RENDER_FLAG_HELP,
  type Codec,
  type Container,
  type RenderFlags,
} from "../../render/options.ts";
import { isExportKept, pickTarget, renderCommand, requestExport } from "../export.ts";
import type { Session } from "../session.ts";
import { useStore } from "../store.ts";
import { Button } from "./coss/button.tsx";
import { Dialog, DialogPopup, DialogTitle } from "./coss/dialog.tsx";
import { Field, inputClass, selectClass } from "./field.tsx";

/** The flags the form sets; the file's name sets `output`. */
type FormFlags = Omit<RenderFlags, "output">;

/** Each flag's field; a flag added to `RENDER_FLAGS` fails the type check until the form has it. */
const LABELS = {
  draft: "Quality",
  codec: "Codec",
  preset: "Preset",
  crf: "CRF",
  fps: "Frame rate",
  scale: "Scale",
  capture: "Capture",
  scene: "Scene",
  range: "Frames",
} satisfies Record<keyof FormFlags, string>;

/**
 * Where an export is: being set up; rendering; rendered, its file on the
 * server until saved, with a line on how it went; saving it; or ended with a
 * line to show.
 */
type Phase =
  | { state: "form" }
  | { state: "rendering"; done: number; total: number; abort: AbortController }
  | { state: "rendered"; url: string; text: string; failed: boolean }
  | { state: "saving"; abort: AbortController }
  | { state: "ended"; text: string; failed: boolean };

/** A field's value as a flag: empty leaves the flag at its default. */
const typed = (value: string): string | undefined => (value === "" ? undefined : value);

/** The message of the flags' first fault, or `undefined` when `reel render` takes them. */
function faultOf(flags: RenderFlags): string | undefined {
  try {
    parseRenderFlags(flags);
    return undefined;
  } catch (error) {
    if (error instanceof UsageError) return error.message;
    throw error;
  }
}

/** Renders the video to a file the reviewer picks, with every option `reel render` has. */
export function ExportDialog({ session }: { session: Session }) {
  const { size, clips, dialog } = useStore(session.view);
  const [form, setForm] = useState<FormFlags>({});
  const [container, setContainer] = useState<Container>(".mp4");
  const [phase, setPhase] = useState<Phase>({ state: "form" });
  const [copied, setCopied] = useState(false);
  const [copyFault, setCopyFault] = useState<string>();
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A change makes the rendered file another export's; the server lets it expire.
  const edited = () =>
    setPhase((last) =>
      last.state === "ended" || last.state === "rendered" ? { state: "form" } : last,
    );
  /** Sets flags; `undefined` or `false` leaves a flag at its default. */
  const set = (patch: { [K in keyof FormFlags]?: FormFlags[K] | undefined }) => {
    setForm((last) => {
      const next = { ...last, ...patch };
      for (const name of Object.keys(next) as (keyof FormFlags)[]) {
        if (next[name] === undefined || next[name] === false) delete next[name];
      }
      return next as FormFlags;
    });
    edited();
  };
  const name = `${session.video}${container}`;
  const flags: RenderFlags = { output: name, ...form };
  const fault = faultOf(flags);
  const command = renderCommand(session.video, flags);
  const codec = (form.codec ?? DEFAULT_CODEC) as Codec;
  const { presets, maxCrf, defaults } = CODECS[codec];
  const { preset, crf } = defaults[form.draft ? "draft" : "full"];
  const scenes = [...new Set(clips.flatMap(({ clip }) => clip.name ?? []))];
  const rendering = phase.state === "rendering";
  const busy = rendering || phase.state === "saving";
  const percent =
    phase.state === "rendering" && phase.total > 0
      ? Math.floor((phase.done / phase.total) * 100)
      : 0;

  /** Renders on the server; the file waits there for Save. */
  const start = async () => {
    const abort = new AbortController();
    setPhase({ state: "rendering", done: 0, total: 0, abort });
    const started = performance.now();
    try {
      const done = await requestExport(
        { project: session.project, video: session.video, flags },
        (count, total) => setPhase({ state: "rendering", done: count, total, abort }),
        abort.signal,
      );
      const wall = (performance.now() - started) / 1000;
      const findings =
        done.findings.length === 0
          ? ""
          : `, ${done.findings.length} finding${done.findings.length === 1 ? "" : "s"}; run reel check`;
      setPhase({
        state: "rendered",
        url: done.url,
        text: `Rendered ${done.frames} frames at ${done.fps} fps in ${wall.toFixed(1)} s${findings}`,
        failed: false,
      });
    } catch (error) {
      const text = abort.signal.aborted
        ? "Export cancelled"
        : error instanceof Error
          ? error.message
          : String(error);
      setPhase({ state: "ended", text, failed: !abort.signal.aborted });
    }
  };

  /**
   * Asks where to save the rendered file, on the click itself as the picker
   * requires (the check before it takes milliseconds of the click's few
   * seconds), and writes it there. A cancelled picker or save keeps the file
   * on the server to save again.
   */
  const save = async (url: string) => {
    const again = (text: string, failed: boolean) =>
      setPhase({ state: "rendered", url, text, failed });
    let target;
    try {
      if (!(await isExportKept(url))) {
        setPhase({ state: "ended", text: "The rendered file is gone; export again", failed: true });
        return;
      }
      target = await pickTarget(name, container);
    } catch (error) {
      again(error instanceof Error ? error.message : String(error), true);
      return;
    }
    if (target === undefined) return;
    const abort = new AbortController();
    setPhase({ state: "saving", abort });
    try {
      setPhase({ state: "ended", text: await target.save(url, abort.signal), failed: false });
    } catch (error) {
      if (abort.signal.aborted) again("Save cancelled", false);
      else again(error instanceof Error ? error.message : String(error), true);
    }
  };

  const copy = async () => {
    setCopyFault(undefined);
    try {
      await navigator.clipboard.writeText(command);
    } catch (error) {
      // Otherwise the clipboard keeps what it had, and that is what gets pasted.
      setCopied(false);
      setCopyFault(`Not copied: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <>
      {/* While a render runs with the dialog closed, its button shows how far it is. */}
      <Button
        variant="outline"
        className="export-button tabular-nums"
        title={rendering ? "Exporting; open to follow or cancel" : "Export the video to a file"}
        onClick={() => session.setDialog("export")}
      >
        <Download aria-hidden />
        {rendering ? `Export ${percent}%` : phase.state === "rendered" ? "Save export" : "Export"}
      </Button>
      <Dialog
        open={dialog === "export"}
        // A render runs on while the dialog is closed; Cancel stops it.
        onOpenChange={(open) => session.setDialog(open ? "export" : undefined)}
      >
        <DialogPopup className="export max-w-md overflow-y-auto p-4">
          <DialogTitle className="mb-4 py-2">Export {session.video}</DialogTitle>
          <fieldset disabled={busy} className="grid grid-cols-2 gap-3">
            <Field label={LABELS.draft} help={RENDER_FLAG_HELP.draft}>
              <select
                className={`${selectClass} quality`}
                value={form.draft ? "draft" : "full"}
                onChange={(event) =>
                  set({
                    draft: event.target.value === "draft",
                    scale: undefined,
                    capture: undefined,
                  })
                }
              >
                <option value="full">Full</option>
                <option value="draft">Draft (half size)</option>
              </select>
            </Field>
            <Field label="Format" help={RENDER_FLAG_HELP.output}>
              <select
                className={`${selectClass} container`}
                value={container}
                onChange={(event) => {
                  setContainer(event.target.value as Container);
                  edited();
                }}
              >
                {Object.keys(CONTAINERS).map((extension) => (
                  <option key={extension} value={extension}>
                    {extension}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={LABELS.codec} help={RENDER_FLAG_HELP.codec}>
              <select
                className={`${selectClass} codec`}
                value={codec}
                onChange={(event) => {
                  const picked = event.target.value;
                  set({
                    codec: picked === DEFAULT_CODEC ? undefined : picked,
                    preset: undefined,
                    crf: undefined,
                  });
                }}
              >
                {(Object.keys(CODECS) as Codec[]).map((codec) => (
                  <option key={codec} value={codec}>
                    {CODECS[codec].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={LABELS.preset} help={RENDER_FLAG_HELP.preset}>
              <select
                className={`${selectClass} preset`}
                value={form.preset ?? ""}
                onChange={(event) => set({ preset: typed(event.target.value) })}
              >
                <option value="">Default ({preset})</option>
                {presets.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`${LABELS.crf} (0–${maxCrf})`} help={RENDER_FLAG_HELP.crf}>
              <input
                className={`${inputClass} crf`}
                inputMode="numeric"
                placeholder={String(crf)}
                value={form.crf ?? ""}
                onChange={(event) => set({ crf: typed(event.target.value) })}
              />
            </Field>
            <Field label={LABELS.fps} help={RENDER_FLAG_HELP.fps}>
              <input
                className={`${inputClass} fps`}
                inputMode="numeric"
                placeholder={size === undefined ? "video's" : String(size.fps)}
                value={form.fps ?? ""}
                onChange={(event) => set({ fps: typed(event.target.value) })}
              />
            </Field>
            <Field label={LABELS.scale} help={RENDER_FLAG_HELP.scale}>
              <input
                className={`${inputClass} scale`}
                inputMode="decimal"
                disabled={form.draft}
                placeholder="1"
                value={form.scale ?? ""}
                onChange={(event) => set({ scale: typed(event.target.value) })}
              />
            </Field>
            <Field label={LABELS.capture} help={RENDER_FLAG_HELP.capture}>
              <input
                className={`${inputClass} capture`}
                inputMode="decimal"
                disabled={form.draft}
                placeholder={form.draft ? "" : String(defaultCapture(Number(form.scale) || 1))}
                value={form.capture ?? ""}
                onChange={(event) => set({ capture: typed(event.target.value) })}
              />
            </Field>
            <Field label={LABELS.scene} help={RENDER_FLAG_HELP.scene}>
              {/* Options are indices, so a scene keeps its name exactly, whatever it is. */}
              <select
                className={`${selectClass} scene`}
                value={form.scene === undefined ? "" : String(scenes.indexOf(form.scene))}
                onChange={(event) => {
                  const index = event.target.value;
                  set({ scene: index === "" ? undefined : scenes[Number(index)]! });
                }}
              >
                <option value="">Whole video</option>
                {scenes.map((scene, index) => (
                  <option key={scene} value={String(index)}>
                    {scene === "" ? '""' : scene}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={LABELS.range} help={RENDER_FLAG_HELP.range}>
              <input
                className={`${inputClass} range`}
                placeholder="all, or a-b"
                value={form.range ?? ""}
                onChange={(event) => set({ range: typed(event.target.value) })}
              />
            </Field>
          </fieldset>
          <div className="mt-4 grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">Same as</span>
            <div className="flex items-start gap-1 rounded-lg bg-muted py-1 ps-2 pe-1">
              <code className="command min-w-0 flex-1 py-1 font-mono text-xs wrap-break-word">
                {command}
              </code>
              <Button
                variant="ghost"
                size="xs"
                aria-label="Copy command"
                title="Copy command"
                onClick={() => void copy()}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              </Button>
            </div>
            {copyFault !== undefined && (
              <p role="alert" className="copy-fault text-xs text-destructive-foreground">
                {copyFault}
              </p>
            )}
          </div>
          <Status phase={phase} fault={fault} />
          <div className="mt-4 flex justify-end gap-2">
            {busy && (
              <Button variant="outline" onClick={() => phase.abort.abort()}>
                Cancel
              </Button>
            )}
            {phase.state === "rendered" ? (
              <Button className="export-save" onClick={() => void save(phase.url)}>
                <Download aria-hidden />
                Save…
              </Button>
            ) : (
              <Button
                className="export-start"
                disabled={busy || fault !== undefined}
                onClick={() => void start()}
              >
                <Download aria-hidden />
                Export
              </Button>
            )}
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** The line under the form: what is wrong with it, the render's progress, or how it ended. */
function Status({ phase, fault }: { phase: Phase; fault: string | undefined }) {
  if (phase.state === "saving") {
    return <p className="progress mt-4 text-xs text-muted-foreground">Saving…</p>;
  }
  if (phase.state === "rendering") {
    const share = phase.total === 0 ? 0 : phase.done / phase.total;
    return (
      <div className="mt-4 grid gap-1.5">
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${share * 100}%` }}
          />
        </div>
        <span className="progress text-xs text-muted-foreground tabular-nums">
          {phase.total === 0
            ? "Starting browsers…"
            : `${phase.done} / ${phase.total} frames, ${Math.floor(share * 100)}%`}
        </span>
      </div>
    );
  }
  const [text, failed] =
    phase.state === "ended" || phase.state === "rendered"
      ? [phase.text, phase.failed]
      : [fault ?? "", fault !== undefined];
  if (text === "") return null;
  return (
    <p
      role="status"
      className={`status mt-4 text-xs whitespace-pre-wrap ${failed ? "text-destructive-foreground" : "text-muted-foreground"}`}
    >
      {text}
    </p>
  );
}
