// Types for scene.js. jsconfig.json adds this file to every scene.js, so a
// module can declare what it exports:
//
//   /** @type {reel.Scene} */
//   export default { duration: 3, build({ q, tl }) { … } };
//
//   /** @type {reel.Assertion[]} */
//   export const expect = [{ appearsBy: ".title", at: 0.5 }];
//
// Put `// @ts-check` at the top of a scene.js to have an editor check it.

declare namespace reel {
  /** Passed to a module's `build`. */
  type SceneContext = {
    /** The module's shadow root. */
    root: ShadowRoot;
    /** `gsap.utils.selector(root)`: queries scoped to the module. */
    q: (selector: string) => Element[];
    /**
     * GSAP __gsap__, bundled with reel. Typed `any` because GSAP's own types
     * are not installed in a reel project; see https://gsap.com/docs/v3/.
     */
    gsap: any;
    /**
     * A paused `gsap.core.Timeline`; reel seeks it to every frame's time,
     * before the `seek` that `build` may return. Typed `any`, as `gsap` is.
     */
    tl: any;
    /** Seeded by the module path: the same sequence on every load. */
    random: () => number;
    width: number;
    height: number;
    fps: number;
  };

  /** Returned by `build` for canvas, Three.js or hand-written drawing; runs after `ctx.tl` is seeked. */
  type CustomSeek = { seek(t: number): void | Promise<void> };

  /** The default export of `scene.js`. */
  type Scene = {
    /** Seconds; omit it to end where the module's last `<reel-scene>` ends. */
    duration?: number;
    build(ctx: SceneContext): void | CustomSeek | Promise<void | CustomSeek>;
  };

  /** One entry of `export const expect`, checked by `reel check`. Selectors match inside the module. */
  type Assertion =
    /** Visible (opacity ≥ 0.5) by second `at`. */
    | { appearsBy: string; at: number }
    /** The first element appears before the second. */
    | { before: [string, string] }
    /** Never leaves the canvas. */
    | { staysInFrame: string }
    /** Never static for longer than `maxStatic` seconds. */
    | { keepsMoving: string; maxStatic: number };
}
