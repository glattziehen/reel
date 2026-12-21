/** A line redrawn in place on a terminal while a command works. */
export type ProgressBar = {
  update(done: number, total: number): void;
  /** Erases the line, so what the command prints next starts on a clean one. */
  clear(): void;
};

/** Redraws at most this often: a terminal repaint per captured frame costs more than it shows. */
const INTERVAL_MS = 100;

/**
 * A progress bar on `stream` labelled `label`, or one that draws nothing
 * without a stream or when it is not a terminal: piped output and `--json`
 * stay as they were.
 */
export function progressBar(label: string, stream: NodeJS.WriteStream | undefined): ProgressBar {
  if (stream?.isTTY !== true) return { update() {}, clear() {} };
  let started: number | undefined;
  let drawn = 0;
  // A terminal that reports no size (a bare pty) gets the usual width.
  const columns = () => stream.columns || 80;
  const draw = (line: string) => stream.write(`\r${line.slice(0, columns() - 1)}\x1b[K`);
  draw(`${label}  starting browsers…`);
  return {
    update(done, total) {
      const now = performance.now();
      // Timed from the first report, once the browsers have booted, so the
      // rate is the capture's own.
      started ??= now;
      if (done < total && now - drawn < INTERVAL_MS) return;
      drawn = now;
      draw(progressLine(label, done, total, (now - started) / 1000, columns()));
    },
    clear() {
      stream.write("\r\x1b[K");
    },
  };
}

/**
 * Progress as JSON lines on `stream`, `{"done":…,"total":…}`, for a program
 * that runs `reel render`: the preview's export reads them.
 */
export function progressLines(stream: { write(text: string): unknown }): ProgressBar {
  let written = -Infinity;
  return {
    update(done, total) {
      const now = performance.now();
      if (done < total && now - written < INTERVAL_MS) return;
      written = now;
      stream.write(`${JSON.stringify({ done, total })}\n`);
    },
    clear() {},
  };
}

/**
 * One line of the bar: `done` of `total` frames after `seconds`, in
 * `columns` characters, with the rate so far and the time left at that rate.
 */
export function progressLine(
  label: string,
  done: number,
  total: number,
  seconds: number,
  columns: number,
): string {
  const rate = seconds > 0 ? done / seconds : 0;
  const percent = total === 0 ? 100 : Math.floor((done / total) * 100);
  const left = done >= total ? "finishing" : rate > 0 ? `${clock((total - done) / rate)} left` : "";
  const text = [
    `${done}/${total} frames`,
    `${percent}%`,
    ...(rate > 0 ? [`${rate.toFixed(0)} frames/s`] : []),
    ...(left === "" ? [] : [left]),
  ].join("  ");
  const width = Math.max(10, Math.min(40, columns - label.length - text.length - 6));
  const filled = total === 0 ? width : Math.round((done / total) * width);
  return `${label}  ${"█".repeat(filled)}${"░".repeat(width - filled)}  ${text}`;
}

function clock(seconds: number): string {
  const whole = Math.ceil(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}
