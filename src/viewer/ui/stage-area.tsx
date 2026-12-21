import { useLayoutEffect, useRef } from "react";
import type { Session } from "../session.ts";
import { useStore } from "../store.ts";

/** The video's stage, the errors that keep it from showing, and short notices. */
export function StageArea({ session }: { session: Session }) {
  const { errors, stale, toast } = useStore(session.view);
  const area = useRef<HTMLDivElement>(null);
  // The stage is the video's iframe and the layers over it, kept by the session.
  useLayoutEffect(() => area.current!.prepend(session.stage.element), [session]);
  return (
    <div ref={area} className="stage-area relative min-h-0 min-w-0 bg-stage p-4">
      {errors.length > 0 && (
        <div className="stage-error absolute top-1/2 left-1/2 max-h-[calc(100%-48px)] w-[min(520px,calc(100%-48px))] -translate-1/2 overflow-auto rounded-lg border border-l-[3px] border-l-destructive bg-popover px-[18px] py-4 shadow-lg">
          <h3 className="mb-2.5 text-sm font-semibold">
            {stale ? "File does not compile. Showing last build." : "Preview unavailable"}
          </h3>
          {errors.map((finding, index) => (
            <div key={index} className="mb-2.5">
              <code className="text-xs text-destructive-foreground">
                {finding.code}
                {finding.file === undefined ? "" : `  ${finding.file}:${finding.line ?? ""}`}
              </code>
              <p className="mt-1">{finding.message}</p>
            </div>
          ))}
        </div>
      )}
      {toast !== undefined && (
        <div className="comment-toast absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-lg border bg-popover px-3 py-2 shadow-lg">
          <span>{toast.text}</span>
          {toast.undo !== undefined && (
            <button
              type="button"
              className="comment-undo cursor-pointer font-semibold text-primary"
              onClick={() => {
                session.dismissToast();
                toast.undo!();
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
