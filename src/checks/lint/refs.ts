import { posix } from "node:path";
import { locateFile, type Root } from "../../project/paths.ts";
import { finding, type Finding } from "../findings.ts";

/** A URL written in a project file, as markup, CSS or an import names it. */
export type Ref = {
  url: string;
  /** Project-relative directory relative URLs resolve against. */
  base: string;
  /** Where it is written, for the finding. */
  file: string;
  line: number;
  /** What holds it, for messages: `<img src>`, `url()`, `import`. */
  what: string;
};

/** What a URL points at: a project file (its project-relative path), the network, or neither. */
export function classify(url: string, base: string): { path: string } | "external" | "other" {
  const trimmed = url.trim();
  if (/^(https?:)?\/\//i.test(trimmed)) return "external";
  // Fragments point into the same tree; data:, blob: and the like load nothing from disk.
  if (trimmed === "" || trimmed.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return "other";
  }
  let path = trimmed.replace(/[?#].*$/s, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // An invalid escape stays as written; the file will not be found either way.
  }
  return { path: path.startsWith("/") ? posix.normalize(path) : posix.join("/", base, path) };
}

/**
 * `external_url` for a URL on the network, `missing_file` for a project path
 * with nothing there or outside the project; `undefined` when it is fine.
 */
export async function checkRef(project: Root, ref: Ref): Promise<Finding | undefined> {
  const target = classify(ref.url, ref.base);
  const at = { file: ref.file, line: ref.line };
  if (target === "external") {
    return finding("external_url", {
      ...at,
      message: `${ref.what} loads ${ref.url.trim()} from the network, which reel blocks`,
      fix: "download the file into the project (fonts into shared/fonts/, libraries into vendor/) and reference it by a relative path",
    });
  }
  if (target === "other") return undefined;
  const located = await locateFile(project, target.path);
  if (typeof located !== "string") return undefined;
  return finding("missing_file", {
    ...at,
    message:
      located === "outside"
        ? `${ref.what} ${ref.url.trim()} points outside the project`
        : `${ref.what} ${ref.url.trim()} is not a file in the project (${target.path.slice(1)})`,
    fix: "fix the path, relative to the file that references it, or add the file",
  });
}
