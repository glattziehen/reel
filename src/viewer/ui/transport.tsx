import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FastForward,
  Film,
  Pause,
  Play,
  Rewind,
  Settings2,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { seconds } from "../findings.ts";
import { SPEEDS } from "../player.ts";
import { DRAFT_SCALES } from "../protocol.ts";
import type { ReactNode } from "react";
import type { Session } from "../session.ts";
import { titleOf } from "../shortcuts.ts";
import { useStore } from "../store.ts";
import { ActionButton } from "./action-button.tsx";
import { Button } from "./coss/button.tsx";
import { Popover, PopoverPopup, PopoverTrigger } from "./coss/popover.tsx";
import { selectClass } from "./select.ts";
import { Timeline } from "./timeline.tsx";

/** As editors lay it out: where the playhead is, the transport in the middle, view options right; the timeline below. */
export function Transport({ session }: { session: Session }) {
  const { actions } = session;
  return (
    <footer className="border-t bg-background px-4 pt-2 pb-6">
      {/* Side columns of equal width keep the transport centred whatever the time's length. */}
      <div className="mb-2 grid grid-cols-[1fr_auto_1fr] items-center gap-4 max-[960px]:grid-cols-[1fr_auto] max-[960px]:gap-2">
        <Time session={session} />
        <div className="flex items-center gap-0.5">
          <ActionButton action={actions.first} icon={SkipBack} />
          <ActionButton action={actions.backTwo} icon={Rewind} />
          <ActionButton action={actions.backOne} icon={ChevronsLeft} />
          <ActionButton action={actions.previousFrame} icon={ChevronLeft} />
          <PlayButton session={session} />
          <ActionButton action={actions.nextFrame} icon={ChevronRight} />
          <ActionButton action={actions.forwardOne} icon={ChevronsRight} />
          <ActionButton action={actions.forwardTwo} icon={FastForward} />
          <ActionButton action={actions.last} icon={SkipForward} />
        </div>
        <Options session={session} />
      </div>
      <Timeline session={session} />
    </footer>
  );
}

function Time({ session }: { session: Session }) {
  const { frame, end, fps } = useStore(session.clock);
  return (
    <span className="time flex items-center gap-1.5 whitespace-pre-wrap text-muted-foreground tabular-nums max-[960px]:col-span-full">
      <Film aria-hidden className="size-4 shrink-0" />
      <span className="sr-only">Frame </span>
      {`${frame} / ${end}   ${clock(frame / fps)} / ${clock((end + 1) / fps)}`}
    </span>
  );
}

/** The transport's centre: the one filled control. */
function PlayButton({ session }: { session: Session }) {
  const { playing } = useStore(session.clock);
  const Icon = playing ? Pause : Play;
  return (
    <Button
      size="icon-lg"
      className="play mx-2"
      title={titleOf(session.actions.play)}
      onClick={session.actions.play.run}
    >
      <Icon aria-hidden className="fill-current" />
      <span className="sr-only">{playing ? "Pause" : "Play"}</span>
    </Button>
  );
}

function Options({ session }: { session: Session }) {
  const { size, rate, draftScale, speed, exact } = useStore(session.view);
  const fps = size?.fps ?? 30;
  // Background drafts' size in pixels, once the page has said its own.
  const pixels = (scale: number) =>
    size === undefined
      ? undefined
      : `${Math.round(size.width * scale)}×${Math.round(size.height * scale)}`;
  // The settings show on their button, so they show without opening it.
  const summary = [`${rate ?? fps} fps`, pixels(draftScale), speed === 1 ? undefined : `${speed}×`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="-me-[11px] flex items-center justify-end gap-3">
      <label
        className="toggle inline-flex cursor-pointer items-center gap-2 whitespace-nowrap text-muted-foreground has-checked:text-foreground"
        title="Show every frame in turn instead of keeping real time"
      >
        {/* A native checkbox drawn as COSS UI's switch: a track whose thumb slides right when on. */}
        <input
          type="checkbox"
          role="switch"
          checked={exact}
          onChange={(event) => session.setExact(event.target.checked)}
          className="relative h-[18px] w-[30px] cursor-pointer appearance-none rounded-full bg-input transition-colors duration-200 outline-none before:absolute before:top-px before:left-px before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform before:duration-150 before:content-[''] checked:bg-primary checked:before:translate-x-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
        />
        Frame-exact
      </label>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              className="settings-button text-muted-foreground tabular-nums hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground"
              title="Preview settings"
            />
          }
        >
          <Settings2 aria-hidden />
          {summary}
        </PopoverTrigger>
        {/* Kept mounted while closed, so its settings stay readable. */}
        <PopoverPopup
          side="top"
          align="end"
          sideOffset={6}
          className="settings w-60"
          portalProps={{ keepMounted: true }}
        >
          <div className="grid gap-3">
            <Field label="Speed">
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  className="speed min-w-0 flex-1 cursor-pointer accent-primary"
                  title="How fast playback runs; the sound keeps its pitch"
                  min={SPEEDS[0]}
                  max={SPEEDS.at(-1)}
                  step={SPEEDS[1]! - SPEEDS[0]!}
                  value={speed}
                  onChange={(event) => session.setSpeed(Number(event.target.value))}
                />
                <output className="w-10 text-right tabular-nums">{speed}×</output>
              </div>
            </Field>
            <Field label="Frame rate">
              <select
                className={`${selectClass} rate`}
                title="Pictures per second for playback; the video's timing stays"
                value={rate === undefined ? "" : String(rate)}
                onChange={(event) =>
                  session.setRate(
                    event.target.value === "" ? undefined : Number(event.target.value),
                  )
                }
              >
                {/* The video's own rate follows its fps through hot updates; 30 and 60 stay chosen. */}
                <option value="">{size === undefined ? "Video" : `Video (${fps} fps)`}</option>
                {[30, 60].map((one) => (
                  <option key={one} value={String(one)}>
                    {one} fps
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Resolution">
              <select
                className={`${selectClass} draft-size`}
                title="Size of the drafts playback shows where they are rendered"
                value={String(draftScale)}
                onChange={(event) => session.setDraftScale(Number(event.target.value))}
              >
                {DRAFT_SCALES.map((scale) => (
                  <option key={scale} value={String(scale)}>
                    {[pixels(scale), `(${scale * 100}%)`].filter(Boolean).join(" ")}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function clock(t: number): string {
  const minutes = Math.floor(t / 60);
  return `${minutes}:${seconds(t - minutes * 60).padStart(5, "0")}`;
}
