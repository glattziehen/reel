// The Export dialog's work without React: where the file goes, the request
// that renders it, and the `reel render` command that does the same.
import { CONTAINERS, renderArgs, type Container, type RenderFlags } from "../render/options.ts";
import { EXPORT_PATH, type ExportEvent, type ExportRequest } from "./protocol.ts";

/** Where an export is saved: a file the reviewer picked, or the browser's downloads. */
export type ExportTarget = {
  /** The file's name, as the reviewer picked it. */
  name: string;
  /**
   * Saves the finished file at `url` there, resolving with the line to show.
   * Aborting `signal` stops the write; a picked file may then be empty or
   * partial, as the picker empties it when it is picked.
   */
  save(url: string, signal: AbortSignal): Promise<string>;
};

/** The File System Access API's save picker, in Chromium only, so not in TypeScript's DOM types. */
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ name: string; createWritable(): Promise<WritableStream> }>;

/**
 * Asks where to save `suggestedName`, a `container` file; `undefined` when
 * the reviewer cancels. Called only once the file is rendered: the picker
 * empties a file it picks at once. A browser without a save picker
 * downloads the file under the suggested name.
 */
export async function pickTarget(
  suggestedName: string,
  container: Container,
): Promise<ExportTarget | undefined> {
  const picker = (window as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker === undefined)
    return {
      name: suggestedName,
      save: async (url, signal) => {
        signal.throwIfAborted();
        download(url, suggestedName);
        // The browser downloads on its own; the server keeps the file until it stops.
        return "Download started";
      },
    };
  let handle;
  try {
    handle = await picker({
      suggestedName,
      types: [
        {
          description: `${container.slice(1).toUpperCase()} video`,
          accept: { [CONTAINERS[container]]: [container] },
        },
      ],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return undefined;
    throw error;
  }
  return {
    name: handle.name,
    async save(url, signal) {
      const response = await fetch(url, { signal });
      if (!response.ok || response.body === null)
        throw new Error(`could not fetch the export: ${response.status}`);
      // Streamed: the file never sits whole in the page's memory.
      await response.body.pipeTo(await handle.createWritable(), { signal });
      // Saved: the server need not keep it.
      await fetch(url, { method: "DELETE" }).catch(() => {});
      return `Saved ${handle.name}`;
    },
  };
}

/**
 * Whether the server still has the finished file at `url`. Asked before the
 * picker opens: the picker empties the file it picks, which a missing export
 * could not fill.
 */
export async function isExportKept(url: string): Promise<boolean> {
  return (await fetch(url, { method: "HEAD" })).ok;
}

function download(url: string, name: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}

/**
 * Renders on the server, calling `progress` as frames are captured; resolves
 * with the finished file's event, or throws with the server's error. Aborting
 * `signal` stops the render.
 */
export async function requestExport(
  request: ExportRequest,
  progress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<Extract<ExportEvent, { type: "done" }>> {
  const response = await fetch(EXPORT_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok || response.body === null) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? `the export failed: ${response.status}`);
  }
  let rest = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line) as ExportEvent;
      if (event.type === "progress") progress(event.done, event.total);
      else if (event.type === "error") throw new Error(event.error);
      else return event;
    }
  }
  throw new Error("the export stopped without a result");
}

/** The `reel render` command that writes the same file as an export with `flags`. */
export function renderCommand(video: string, flags: RenderFlags): string {
  return ["reel render", `--video ${video}`, ...renderArgs(flags).map(shellWord)].join(" ");
}

/** `word` as one shell word: quoted when it holds anything but safe characters. */
const shellWord = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
