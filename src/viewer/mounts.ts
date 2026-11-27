// Questions the viewer asks of the shown tree's mounts. No DOM, so tests
// call them directly.
import type { ModuleInfo } from "../runtime/index.ts";

/** Each mount's visible window: its own, cut by every ancestor's. */
function windows(modules: ModuleInfo[]): Map<string, [number, number]> {
  const result = new Map<string, [number, number]>();
  // Parents come before children.
  for (const module of modules) {
    const outer = module.parentId === null ? undefined : result.get(module.parentId);
    result.set(module.id, [
      Math.max(module.start, outer?.[0] ?? -Infinity),
      Math.min(module.end, outer?.[1] ?? Infinity),
    ]);
  }
  return result;
}

/**
 * The mount of module `path` showing at `t`: of a module mounted twice, the
 * copy on screen then. Without `t`, or with no copy showing, its first mount.
 */
export function mountAt(modules: ModuleInfo[], path: string, t?: number): ModuleInfo | undefined {
  const mounts = modules.filter((module) => module.path === path);
  if (t === undefined) return mounts[0];
  const shown = windows(modules);
  return (
    mounts.find((module) => {
      const [from, to] = shown.get(module.id)!;
      return t >= from && t < to;
    }) ?? mounts[0]
  );
}

/** The deepest mount showing at `t`, the later one of two at the same depth: what a reference names. */
export function leafAt(modules: ModuleInfo[], t: number): ModuleInfo | undefined {
  const shown = windows(modules);
  const depth = new Map<string, number>();
  let leaf: ModuleInfo | undefined;
  for (const module of modules) {
    const level = module.parentId === null ? 0 : depth.get(module.parentId)! + 1;
    depth.set(module.id, level);
    const [from, to] = shown.get(module.id)!;
    if (t < from || t >= to) continue;
    if (leaf === undefined || level >= depth.get(leaf.id)!) leaf = module;
  }
  return leaf;
}

/** Whether mount `id` is `ancestor` or lies below it. */
export function isWithin(modules: ModuleInfo[], id: string, ancestor: string): boolean {
  const byId = new Map(modules.map((module) => [module.id, module]));
  for (let at = byId.get(id); at !== undefined; at = byId.get(at.parentId ?? "\0")) {
    if (at.path === ancestor) return true;
  }
  return false;
}
