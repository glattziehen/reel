import { useState } from "react";
import { byPriority, seconds } from "../findings.ts";
import type { Session } from "../session.ts";
import { useStore } from "../store.ts";
import { cn } from "./coss/cn.ts";

/** The findings, errors first; choosing one seeks to it and outlines its element. */
export function FindingsPanel({ session, hidden }: { session: Session; hidden: boolean }) {
  const { findings, checked, size } = useStore(session.view);
  const [selected, setSelected] = useState<string>();
  const fps = size?.fps ?? 30;
  const errors = findings.filter((item) => item.finding.severity === "error").length;
  const notes = findings.length - errors;
  const span = ([first, last]: [number, number]) => {
    const at = `${seconds(first / fps)}s`;
    return first === last ? `f${first} (${at})` : `f${first}–f${last} (${at})`;
  };
  return (
    <section className="findings flex min-h-0 flex-1 flex-col" hidden={hidden}>
      {findings.length > 0 && (
        <div
          className={cn(
            "border-b px-4 py-2.5 text-xs text-muted-foreground",
            errors > 0 && "text-destructive-foreground",
          )}
        >
          {`${errors} error${errors === 1 ? "" : "s"}, ${notes} note${notes === 1 ? "" : "s"}`}
        </div>
      )}
      <ol className="overflow-auto">
        {findings.length === 0 && (
          <li className="px-4 py-6 text-muted-foreground">
            {checked ? "No findings" : "Run reel check"}
          </li>
        )}
        {byPriority(findings).map((item) => {
          const { finding } = item;
          const where = [
            finding.file === undefined
              ? undefined
              : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`,
            finding.clip,
          ].filter((part) => part !== undefined);
          const choose = () => {
            setSelected(item.key);
            session.select(item);
          };
          const error = finding.severity === "error";
          return (
            <li
              key={item.key}
              tabIndex={0}
              data-code={finding.code}
              className={cn(
                `finding ${finding.severity} cursor-pointer border-b border-l-[3px] py-2.5 pr-4 pl-[13px] outline-none hover:bg-accent focus-visible:bg-accent`,
                error ? "border-l-destructive" : "border-l-warning",
                item.key === selected && "selected bg-primary/8 hover:bg-primary/8",
              )}
              onClick={choose}
              onKeyDown={(event) => {
                if (event.key === "Enter") choose();
              }}
            >
              <div className="flex justify-between gap-2 text-xs">
                <span
                  className={cn(
                    "font-semibold",
                    error ? "text-destructive-foreground" : "text-warning-foreground",
                  )}
                >
                  {finding.code}
                </span>
                {item.at !== undefined && (
                  <span className="finding-time text-muted-foreground tabular-nums">
                    {span(item.at)}
                  </span>
                )}
              </div>
              <p className="mt-1 wrap-anywhere">{finding.message}</p>
              {finding.fix !== undefined && (
                <p className="mt-1 text-muted-foreground wrap-anywhere">{finding.fix}</p>
              )}
              <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
                {[...where, item.source].join(" / ")}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
