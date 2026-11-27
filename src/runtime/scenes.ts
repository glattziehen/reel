import { modulePath } from "./protocol.ts";

// The rules for <reel-scene> markup. The runtime reads scenes from the DOM and
// src/project/tree.ts from parse5; both describe them as SceneRefs and check
// them here, so the two cannot disagree. No DOM and no Node imports.

/** A `<reel-scene>` element as either side reads it. */
export type SceneRef = {
  /** Attribute values, entities decoded; `null` when absent. */
  src: string | null;
  start: string | null;
  overlap: string | null;
  /** Index of its nearest `<reel-sequence>` ancestor among the module's sequences; `null` outside any. */
  sequence: number | null;
  /** Inside another `<reel-scene>`, as `<reel-scene />` makes the next scene. */
  nested: boolean;
  /** Inside `<svg>` or `<math>`, even in HTML content such as `<foreignObject>`. */
  foreign: boolean;
  /**
   * Inside `<select>`. Chromium keeps it there; parse5, on the older parsing
   * rules, drops it, so the static tree finds it by parsing the select's source.
   */
  inSelect: boolean;
};

export type SceneProblem = {
  code: "module_markup_invalid" | "module_cycle";
  message: string;
  fix: string;
};

/** A valid scene: the child's project path and its timing attributes in seconds. */
export type CheckedScene = { path: string; start?: number; overlap?: number };

/**
 * Checks the scenes of module `path`, whose ancestors (top first) are
 * `ancestors`. Returns, per scene, the checked scene or its first problem.
 * Rules that need the children's durations live in the runtime.
 */
export function checkScenes(
  path: string,
  ancestors: string[],
  scenes: SceneRef[],
): (CheckedScene | SceneProblem)[] {
  const chain = [...ancestors, path];
  return scenes.map((scene, index) => {
    const tag = `<reel-scene src="${scene.src ?? ""}">`;
    const invalid = (message: string, fix: string): SceneProblem => ({
      code: "module_markup_invalid",
      message: `${tag} ${message}`,
      fix,
    });
    if (scene.foreign) {
      return invalid(
        "is inside <svg> or <math>",
        "move the <reel-scene> out of the <svg> or <math>",
      );
    }
    if (scene.inSelect) {
      return invalid("is inside <select>", "move the <reel-scene> out of the <select>");
    }
    if (scene.nested) {
      return invalid(
        "is inside another <reel-scene>",
        "close every <reel-scene> with </reel-scene>: HTML has no self-closing custom elements",
      );
    }
    const child = scene.src === null ? undefined : modulePath(path, scene.src);
    if (child === undefined) {
      return invalid(
        "does not name a module directory inside the project",
        "set src to the child module's directory, relative to this module",
      );
    }
    if (chain.includes(child)) {
      return {
        code: "module_cycle",
        message: `modules mount each other: ${[...chain, child].map(moduleLabel).join(" → ")}`,
        fix: `remove the ${tag} that closes the cycle`,
      };
    }
    const timing: { start?: number; overlap?: number } = {};
    for (const name of ["start", "overlap"] as const) {
      const value = scene[name];
      if (value === null) continue;
      const seconds = Number(value);
      if (value.trim() === "" || !Number.isFinite(seconds) || seconds < 0) {
        return invalid(
          `has ${name}="${value}", which is not a number of seconds >= 0`,
          `set ${name} to a number of seconds, e.g. ${name}="0.5"`,
        );
      }
      timing[name] = seconds;
    }
    const first =
      scene.sequence === null ||
      !scenes.slice(0, index).some((other) => other.sequence === scene.sequence);
    if (timing.overlap !== undefined && timing.start === undefined && first) {
      return invalid(
        "has an overlap but no scene before it",
        "remove overlap from the first scene of a sequence",
      );
    }
    return { path: child, ...timing };
  });
}

export function isProblem(result: CheckedScene | SceneProblem): result is SceneProblem {
  return "code" in result;
}

/** A module's name in messages. */
export function moduleLabel(path: string): string {
  return path === "" ? "(root)" : path;
}
