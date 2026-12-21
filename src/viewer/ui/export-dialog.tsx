import { Check, Copy, Download } from "lucide-react";
import { useRef, useState } from "react";
import { UsageError } from "../../cli/parse.ts";
import {
  CODECS,
  CONTAINERS,
  parseRenderFlags,
  type Codec,
  type Container,
  type RenderFlags,
} from "../../render/options.ts";
import { pickTarget, renderCommand, requestExport } from "../export.ts";
import type { Session } from "../session.ts";
import { useStore } from "../store.ts";
import { Button } from "./coss/button.tsx";
import { Dialog, DialogPopup, DialogTitle } from "./coss/dialog.tsx";
import { Field, inputClass, selectClass } from "./field.tsx";

/** The form's values as typed; empty means the render's default. */
type Form = {
  draft: boolean;
  container: Container;
  codec: Codec;
  preset: string;
  crf: string;
  fps: string;
  scale: string;
  capture: string;
  scene: string;
  range: string;
};

const EMPTY: Form = {
  draft: false,
  container: ".mp4",
  codec: "h264",
  preset: "",
  crf: "",
  fps: "",
  scale: "",
  capture: "",
  scene: "",
  range: "",
};

/** Where an export is: being set up, rendering, or ended with a line to show. */
type Phase =
  | { state: "form" }
  | { state: "rendering"; done: number; total: number; abort: AbortController }
  | { state: "ended"; text: string; failed: boolean };

/** The form as `reel render` flags, leaving out what is at its default. */
function flagsOf(form: Form, output: string): RenderFlags {
  const flags: RenderFlags = { output };
  if (form.draft) flags.draft = true;
  if (form.codec !== "h264") flags.codec = form.codec;
  for (const name of ["preset", "crf", "fps", "scale", "capture", "scene", "range"] as const) {
    const value = form[name].trim();
    if (value !== "") flags[name] = value;
  }
  return flags;
}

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
  const { size, clips } = useStore(session.view);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [phase, setPhase] = useState<Phase>({ state: "form" });
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const set = (patch: Partial<Form>) => {
    setForm((last) => ({ ...last, ...patch }));
    setPhase((last) => (last.state === "ended" ? { state: "form" } : last));
  };
  const name = `${session.video}${form.container}`;
  const flags = flagsOf(form, name);
  const fault = faultOf(flags);
  const command = renderCommand(session.video, flags);
  const defaults = CODECS[form.codec].defaults[form.draft ? "draft" : "full"];
  const scenes = [...new Set(clips.flatMap(({ clip }) => clip.name ?? []))];
  const rendering = phase.state === "rendering";

  const start = async () => {
    const target = await pickTarget(name).catch((error: unknown) => {
      setPhase({ state: "ended", text: String(error), failed: true });
      return undefined;
    });
    if (target === undefined) return;
    // The picked name decides the container: a .mkv picked for a .mp4 suggestion writes Matroska.
    const picked = { ...flags, output: target.name };
    const pickedFault = faultOf(picked);
    if (pickedFault !== undefined) {
      setPhase({ state: "ended", text: pickedFault, failed: true });
      return;
    }
    const abort = new AbortController();
    setPhase({ state: "rendering", done: 0, total: 0, abort });
    const started = performance.now();
    try {
      const done = await requestExport(
        { project: session.project, video: session.video, flags: picked },
        (count, total) => setPhase({ state: "rendering", done: count, total, abort }),
        abort.signal,
      );
      await target.save(done.url);
      const wall = (performance.now() - started) / 1000;
      const findings =
        done.findings.length === 0
          ? ""
          : `, ${done.findings.length} finding${done.findings.length === 1 ? "" : "s"}; run reel check`;
      setPhase({
        state: "ended",
        text: `Saved ${target.name}: ${done.frames} frames at ${done.fps} fps in ${wall.toFixed(1)} s${findings}`,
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

  const copy = async () => {
    await navigator.clipboard.writeText(command);
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <>
      <Button variant="outline" className="export-button" onClick={() => setOpen(true)}>
        <Download aria-hidden />
        Export
      </Button>
      <Dialog
        open={open}
        // A render runs on while the dialog is closed; Cancel stops it.
        onOpenChange={setOpen}
      >
        <DialogPopup className="export max-w-md overflow-y-auto p-4">
          <DialogTitle className="mb-4 py-2">Export {session.video}</DialogTitle>
          <fieldset disabled={rendering} className="grid grid-cols-2 gap-3">
            <Field label="Quality">
              <select
                className={`${selectClass} quality`}
                value={form.draft ? "draft" : "full"}
                onChange={(event) =>
                  set({ draft: event.target.value === "draft", scale: "", capture: "" })
                }
              >
                <option value="full">Full</option>
                <option value="draft">Draft (half size)</option>
              </select>
            </Field>
            <Field label="Format">
              <select
                className={`${selectClass} container`}
                value={form.container}
                onChange={(event) => set({ container: event.target.value as Container })}
              >
                {Object.keys(CONTAINERS).map((extension) => (
                  <option key={extension} value={extension}>
                    {extension}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Codec">
              <select
                className={`${selectClass} codec`}
                value={form.codec}
                onChange={(event) =>
                  set({ codec: event.target.value as Codec, preset: "", crf: "" })
                }
              >
                {(Object.keys(CODECS) as Codec[]).map((codec) => (
                  <option key={codec} value={codec}>
                    {CODECS[codec].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Preset">
              <select
                className={`${selectClass} preset`}
                value={form.preset}
                onChange={(event) => set({ preset: event.target.value })}
              >
                <option value="">Default ({defaults.preset})</option>
                {CODECS[form.codec].presets.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`CRF (0–${CODECS[form.codec].maxCrf}, lower is better)`}>
              <input
                className={`${inputClass} crf`}
                inputMode="numeric"
                placeholder={String(defaults.crf)}
                value={form.crf}
                onChange={(event) => set({ crf: event.target.value })}
              />
            </Field>
            <Field label="Frame rate">
              <input
                className={`${inputClass} fps`}
                inputMode="numeric"
                placeholder={size === undefined ? "video's" : String(size.fps)}
                value={form.fps}
                onChange={(event) => set({ fps: event.target.value })}
              />
            </Field>
            <Field label="Scale">
              <input
                className={`${inputClass} scale`}
                inputMode="decimal"
                disabled={form.draft}
                placeholder="1"
                value={form.scale}
                onChange={(event) => set({ scale: event.target.value })}
              />
            </Field>
            <Field label="Capture">
              <input
                className={`${inputClass} capture`}
                inputMode="decimal"
                disabled={form.draft}
                placeholder={form.draft ? "" : String(Math.max(2, Number(form.scale) || 1))}
                value={form.capture}
                onChange={(event) => set({ capture: event.target.value })}
              />
            </Field>
            <Field label="Scene">
              <select
                className={`${selectClass} scene`}
                value={form.scene}
                onChange={(event) => set({ scene: event.target.value })}
              >
                <option value="">Whole video</option>
                {scenes.map((scene) => (
                  <option key={scene} value={scene}>
                    {scene}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Frames">
              <input
                className={`${inputClass} range`}
                placeholder="all, or a-b"
                value={form.range}
                onChange={(event) => set({ range: event.target.value })}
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
          </div>
          <Status phase={phase} fault={fault} />
          <div className="mt-4 flex justify-end gap-2">
            {rendering && (
              <Button variant="outline" onClick={() => phase.abort.abort()}>
                Cancel
              </Button>
            )}
            <Button
              className="export-start"
              disabled={rendering || fault !== undefined}
              onClick={() => void start()}
            >
              <Download aria-hidden />
              Export…
            </Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** The line under the form: what is wrong with it, the render's progress, or how it ended. */
function Status({ phase, fault }: { phase: Phase; fault: string | undefined }) {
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
    phase.state === "ended" ? [phase.text, phase.failed] : [fault ?? "", fault !== undefined];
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
