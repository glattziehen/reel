// Read-only git queries for `reel diff`. Nothing here writes to the user's
// repository: the base tree is exported through a temporary index file, not
// a worktree, so `git worktree list`, the index and refs stay as they were.
import { execFile } from "node:child_process";
import { relative, sep } from "node:path";

/** Where a project sits in its repository. */
export type Repo = {
  /** Absolute path of the working tree's top directory. */
  top: string;
  /** The project root relative to `top`, `/`-separated, without a trailing slash; `""` at the top. */
  prefix: string;
};

/** A blob or gitlink in a tree, from `git ls-tree -r -l`. */
export type TreeEntry = { path: string; mode: string; size: number };

// `.reel/` holds reel's caches, base trees included, and `node_modules/` what
// npm installed, which the base borrows whole (see `src/diff/base.ts`):
// neither is part of what an edit changes. Pathspecs are relative to the
// project root, where commands run.
const OURS = [":(exclude).reel", ":(exclude)node_modules"];

type Run = { stdout: string; stderr: string; code: number };

/** Runs git; a non-zero exit is a result, a git that cannot start rejects. */
function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<Run> {
  return new Promise((done, fail) => {
    execFile(
      "git",
      args,
      { cwd, env, maxBuffer: 1 << 30, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error === null) return done({ stdout, stderr, code: 0 });
        if (typeof error.code === "number") return done({ stdout, stderr, code: error.code });
        fail(error);
      },
    );
  });
}

async function gitOk(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const result = await git(cwd, args, env);
  if (result.code !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.trim() || `exit ${result.code}`}`);
  }
  return result.stdout;
}

const nulList = (text: string): string[] => text.split("\0").filter((entry) => entry !== "");

/**
 * The repository around `projectRoot`, or a reason there is none: git is not
 * installed, or the directory is not inside a working tree.
 */
export async function repoOf(projectRoot: string): Promise<Repo | { missing: string }> {
  let result: Run;
  try {
    result = await git(projectRoot, ["rev-parse", "--show-toplevel"]);
  } catch {
    return { missing: "git is not installed" };
  }
  if (result.code !== 0) return { missing: `${projectRoot} is not inside a git repository` };
  const top = result.stdout.trim();
  return { top, prefix: relative(top, projectRoot).split(sep).join("/") };
}

/** The commit `rev` names, as a full sha; `undefined` when it names none. */
export async function resolveCommit(repo: Repo, rev: string): Promise<string | undefined> {
  const result = await git(repo.top, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

/** The id of the project's tree in `commit`; `undefined` when the project did not exist there. */
export async function projectTree(repo: Repo, commit: string): Promise<string | undefined> {
  const result = await git(repo.top, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${commit}:${repo.prefix}`,
  ]);
  if (result.code !== 0) return undefined;
  const id = result.stdout.trim();
  const type = await gitOk(repo.top, ["cat-file", "-t", id]);
  return type.trim() === "tree" ? id : undefined;
}

/** Every blob and gitlink under `tree`, recursively, paths relative to it. */
export async function listTree(repo: Repo, tree: string): Promise<TreeEntry[]> {
  const out = await gitOk(repo.top, ["ls-tree", "-r", "-l", "-z", tree]);
  return nulList(out).map((line) => {
    // "<mode> SP <type> SP <object> SP+ <size> TAB <path>"
    const tab = line.indexOf("\t");
    const [mode, , , size] = line.slice(0, tab).split(/ +/);
    return { path: line.slice(tab + 1), mode: mode!, size: Number(size) || 0 };
  });
}

/**
 * Writes the files of `tree` into `dest` (which must end in a separator and
 * not exist yet), through the temporary index file `index`, at the project's
 * path in the repository, with the attributes `commit` has (not the working
 * tree's), so line endings and checkout filters apply as a checkout of that
 * commit would (Git LFS content arrives when git-lfs is installed). Returns
 * the directory that holds the project.
 */
export async function exportTree(
  repo: Repo,
  commit: string,
  tree: string,
  dest: string,
  index: string,
): Promise<string> {
  const env = { ...process.env, GIT_INDEX_FILE: index, GIT_ATTR_SOURCE: commit };
  const prefix = repo.prefix === "" ? [] : [`--prefix=${repo.prefix}/`];
  await gitOk(repo.top, ["read-tree", ...prefix, tree], env);
  await gitOk(repo.top, ["checkout-index", "--all", "--force", `--prefix=${dest}`], env);
  return repo.prefix === "" ? dest : `${dest}${repo.prefix}`;
}

/**
 * Project files that differ between `commit` and the working tree, staged,
 * unstaged and untracked (ignored files excluded), project-relative.
 * Deleted files are included; renames count as a delete and an add.
 */
export async function changedFiles(projectRoot: string, commit: string): Promise<string[]> {
  const [tracked, untracked] = await Promise.all([
    gitOk(projectRoot, [
      "diff",
      "--name-only",
      "--no-renames",
      "--relative",
      "-z",
      commit,
      "--",
      ".",
      ...OURS,
    ]),
    gitOk(projectRoot, ["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ...OURS]),
  ]);
  return [...new Set([...nulList(tracked), ...nulList(untracked)])].sort();
}

/**
 * Ignored files in the project, project-relative: they exist only in the
 * working tree. A directory ignored whole is one entry ending in `/`.
 */
export async function ignoredFiles(projectRoot: string): Promise<string[]> {
  const out = await gitOk(projectRoot, [
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "-z",
    "--",
    ".",
    ...OURS,
  ]);
  // `--directory` names `.reel/` itself despite the exclusion, which only
  // matches the paths inside it.
  return nulList(out).filter((path) => !/^(\.reel|node_modules)(\/|$)/.test(path));
}
