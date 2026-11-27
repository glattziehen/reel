/** One problem reported by any check; the shape every command shares. */
export type Finding = {
  /** Stable snake_case id from the plan's finding catalog. */
  code: string;
  severity: "error" | "warning" | "info";
  /** Span in seconds; absent for static findings. */
  time?: [t0: number, t1: number];
  file?: string;
  line?: number;
  selector?: string;
  rect?: { x: number; y: number; w: number; h: number };
  message: string;
  /** Concrete change; absent on info. */
  fix?: string;
};

/** Aborts a command with findings that explain why it cannot go on. */
export class FindingsError extends Error {
  readonly findings: Finding[];

  constructor(findings: Finding[]) {
    super(findings.map((finding) => finding.message).join("\n"));
    this.findings = findings;
  }
}

export function hasErrors(findings: Finding[]): boolean {
  return findings.some((finding) => finding.severity === "error");
}

export function formatFinding(finding: Finding): string {
  const where = [
    finding.file === undefined
      ? undefined
      : `${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`,
    finding.time === undefined ? undefined : `t=${finding.time[0]}-${finding.time[1]}s`,
    finding.selector,
  ].filter((part) => part !== undefined);
  const head = `${finding.severity} ${finding.code}${where.length > 0 ? ` (${where.join(", ")})` : ""}: ${finding.message}`;
  return finding.fix === undefined ? head : `${head}\n  fix: ${finding.fix}`;
}
