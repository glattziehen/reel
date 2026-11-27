// What the viewer's page does differently from capture's, before anything
// else runs. The viewer runs the page in the user's browser, where
// Playwright's frozen clock is absent. A module that uses timers, requestAnimationFrame or the
// current time breaks a lint rule; here it gets what capture gives it: time
// stands at 0 and no callback ever runs. The viewer then shows what the
// render shows, not motion the render would lack. Imported first by the
// runtime, so GSAP and modules only ever see these functions.

type Boot = { live?: boolean };

declare global {
  interface Window {
    /** Viewer: URLs the page's content security policy blocked, for the findings panel. */
    __reelBlocked?: string[];
  }
}

function freeze(): void {
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(0);
      else super(...(args as [number]));
    }
    static override now(): number {
      return 0;
    }
  }
  let nextId = 1;
  const never = () => nextId++;
  const ignore = () => {};
  Object.assign(window, {
    Date: FrozenDate,
    setTimeout: never,
    setInterval: never,
    requestAnimationFrame: never,
    requestIdleCallback: never,
    clearTimeout: ignore,
    clearInterval: ignore,
    cancelAnimationFrame: ignore,
    cancelIdleCallback: ignore,
  });
  performance.now = () => 0;
}

const boot = JSON.parse(document.getElementById("reel-boot")?.textContent ?? "{}") as Boot;
if (boot.live === true) {
  freeze();
  // The server's policy blocks other hosts here, as capture's proxy does
  // there; the viewer lists each blocked URL as capture reports it.
  window.__reelBlocked = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    window.__reelBlocked!.push(event.blockedURI);
  });
}
export {};
