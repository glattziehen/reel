// Type-level test, checked by `tsc --noEmit`: the types `reel init` writes to
// .reel/types.d.ts must match the runtime's own, except `gsap` and `tl`, which
// are `any` there because GSAP's types are not installed in a user's project.
// The generated file declares a global namespace, as a user project sees it; an import cannot load it.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../templates/reel/types.d.ts" />
import type { CustomSeek, Scene, SceneContext } from "../src/runtime/mount.ts";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type IsAny<T> = 0 extends 1 & T ? true : false;
type Untyped = "gsap" | "tl";
type Generated<T> = Omit<T, Untyped>;

export const sceneTypesMatch: [
  Equal<keyof reel.SceneContext, keyof SceneContext>,
  Equal<Generated<reel.SceneContext>, Generated<SceneContext>>,
  IsAny<reel.SceneContext["gsap"]>,
  IsAny<reel.SceneContext["tl"]>,
  Equal<reel.CustomSeek, CustomSeek>,
  Equal<Omit<reel.Scene, "build">, Omit<Scene, "build">>,
  Equal<ReturnType<reel.Scene["build"]>, ReturnType<Scene["build"]>>,
] = [true, true, true, true, true, true, true];
