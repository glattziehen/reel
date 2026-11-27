import { reelVersion } from "../assets.ts";
import type { Finding } from "../checks/findings.ts";
import type { ProjectConfig } from "./config.ts";

/**
 * Semantic-version precedence of `a` against `b`: negative, 0 or positive;
 * undefined when either is not a version (build metadata is ignored).
 */
export function compareVersions(a: string, b: string): number | undefined {
  const [left, right] = [parse(a), parse(b)];
  if (left === undefined || right === undefined) return undefined;
  for (let i = 0; i < 3; i++) {
    const difference = left.core[i]! - right.core[i]!;
    if (difference !== 0) return Math.sign(difference);
  }
  // A pre-release sorts before its release.
  if (left.pre.length === 0 || right.pre.length === 0) {
    return Math.sign(right.pre.length - left.pre.length);
  }
  for (let i = 0; i < Math.min(left.pre.length, right.pre.length); i++) {
    const [x, y] = [left.pre[i]!, right.pre[i]!];
    if (x === y) continue;
    const [xNumber, yNumber] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (xNumber && yNumber) return Math.sign(Number(x) - Number(y));
    if (xNumber !== yNumber) return xNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return Math.sign(left.pre.length - right.pre.length);
}

function parse(version: string): { core: number[]; pre: string[] } | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version);
  if (match === null) return undefined;
  return { core: match.slice(1, 4).map(Number), pre: match[4]?.split(".") ?? [] };
}

/**
 * How the project's recorded `reel` version relates to this CLI: `reel_outdated`
 * when the CLI is newer, `cli_outdated` when the project was refreshed by a
 * newer reel, nothing when they match or the project records none.
 */
export function versionFinding(config: ProjectConfig, cli = reelVersion): Finding | undefined {
  if (config.reel === undefined) return undefined;
  const order = compareVersions(cli, config.reel);
  if (order === undefined || order === 0) return undefined;
  if (order > 0) {
    return {
      code: "reel_outdated",
      severity: "info",
      file: "reel.json",
      message: `this project was last refreshed by reel ${config.reel}, and this is reel ${cli}; run \`reel init\` to update AGENTS.md and .reel/ (your own files stay as they are)`,
    };
  }
  return {
    code: "cli_outdated",
    severity: "warning",
    file: "reel.json",
    message: `this project was last refreshed by reel ${config.reel}, newer than this reel ${cli}; findings may miss or misreport what the newer version checks`,
    fix: `upgrade reel to ${config.reel} or later`,
  };
}

/**
 * `reel.json`'s text with its top-level `"reel"` field set to `version`. Only
 * that value changes, or one member is added before the first; every other
 * byte stays, so the user's formatting survives. `text` must be valid JSON
 * holding an object.
 */
export function setVersionField(text: string, version: string): string {
  const { open, members } = topLevelMembers(text);
  const value = JSON.stringify(version);
  const existing = members.findLast((member) => member.key === "reel");
  if (existing !== undefined) {
    return `${text.slice(0, existing.valueStart)}${value}${text.slice(existing.valueEnd)}`;
  }
  const first = members[0];
  if (first === undefined)
    return `${text.slice(0, open + 1)}"reel": ${value}${text.slice(open + 1)}`;
  // Repeat the first member's own spacing: before its key, and around its colon.
  const indent = text.slice(open + 1, first.keyStart);
  const colon = text.slice(first.keyEnd, first.valueStart);
  return `${text.slice(0, first.keyStart)}"reel"${colon}${value},${indent}${text.slice(first.keyStart)}`;
}

type Member = {
  key: string;
  keyStart: number;
  keyEnd: number;
  valueStart: number;
  valueEnd: number;
};

/** Source spans of the top-level object's members; `open` is the offset of its `{`. */
function topLevelMembers(text: string): { open: number; members: Member[] } {
  let i = 0;
  const space = () => {
    while (/\s/.test(text[i] ?? "")) i++;
  };
  const string = () => {
    i++;
    while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i++;
  };
  const value = (): void => {
    const opener = text[i];
    if (opener === '"') return string();
    if (opener !== "{" && opener !== "[") {
      while (i < text.length && !/[\s,\]}]/.test(text[i]!)) i++;
      return;
    }
    i++;
    space();
    const closer = opener === "{" ? "}" : "]";
    while (text[i] !== closer) {
      if (opener === "{") {
        string();
        space();
        i++; // the colon
        space();
      }
      value();
      space();
      if (text[i] === ",") i++;
      space();
    }
    i++;
  };
  space();
  const open = i;
  i++;
  space();
  const members: Member[] = [];
  while (text[i] !== "}") {
    const keyStart = i;
    string();
    const keyEnd = i;
    space();
    i++;
    space();
    const valueStart = i;
    value();
    members.push({
      key: JSON.parse(text.slice(keyStart, keyEnd)) as string,
      keyStart,
      keyEnd,
      valueStart,
      valueEnd: i,
    });
    space();
    if (text[i] === ",") i++;
    space();
  }
  return { open, members };
}
