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
import { pickTarget, renderCommand, requestExport } from "../export.ts";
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

/** Where an export is: being set up, rendering, or ended with a line to show. */
type Phase =
  | { state: "form" }
  | { state: "rendering"; done: number; total: number; abort: AbortController }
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
  const { size, clips } = useStore(session.view);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormFlags>({});
  const [container, setContainer] = useState<Container>(".mp4");
  /** The flags of the last export started, with the picked file's name, shown until the form changes. */
  const [submitted, setSubmitted] = useState<RenderFlags>();
  const [phase, setPhase] = useState<Phase>({ state: "form" });
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const edited = () => {
    setSubmitted(undefined);
    setPhase((last) => (last.state === "ended" ? { state: "form" } : last));
  };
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
  const command = renderCommand(session.video, submitted ?? flags);
  const codec = (form.codec ?? DEFAULT_CODEC) as Codec;
  const known = Object.hasOwn(CODECS, codec);
  const defaults = known ? CODECS[codec].defaults[form.draft ? "draft" : "full"] : undefined;
  const scenes = [...new Set(clips.flatMap(({ clip }) => clip.name ?? []))];
  const rendering = phase.state === "rendering";
  const percent =
    phase.state === "rendering" && phase.total > 0
      ? Math.floor((phase.done / phase.total) * 100)
      : 0;

  const start = async () => {
    const target = await pickTarget(name).catch((error: unknown) => {
      setPhase({ state: "ended", text: String(error), failed: true });
      return undefined;
    });
    if (target === undefined) return;
    // The picked name decides the container: a .mkv picked for a .mp4 suggestion writes Matroska.
    const picked = { ...flags, output: target.name };
    setSubmitted(picked);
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
      await target.save(done.url, abort.signal);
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
      {/* While a render runs with the dialog closed, its button shows how far it is. */}
      <Button
        variant="outline"
        className="export-button tabular-nums"
        title={rendering ? "Exporting; open to follow or cancel" : "Export the video to a file"}
        onClick={() => setOpen(true)}
      >
        <Download aria-hidden />
        {rendering ? `Export ${percent}%` : "Export"}
      </Button>
      <Dialog
        open={open}
        // A render runs on while the dialog is closed; Cancel stops it.
        onOpenChange={setOpen}
      >
        <DialogPopup className="export max-w-md overflow-y-auto p-4">
          <DialogTitle className="mb-4 py-2">Export {session.video}</DialogTitle>
          <fieldset disabled={rendering} className="grid grid-cols-2 gap-3">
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
                <option value="">Default ({defaults?.preset})</option>
                {(known ? CODECS[codec].presets : []).map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={`${LABELS.crf} (0–${known ? CODECS[codec].maxCrf : ""})`}
              help={RENDER_FLAG_HELP.crf}
            >
              <input
                className={`${inputClass} crf`}
                inputMode="numeric"
                placeholder={String(defaults?.crf ?? "")}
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
