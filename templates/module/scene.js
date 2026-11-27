// A module: its length in seconds and a `build` that adds tweens to the paused
// GSAP timeline `tl`. Its parent places it in time; here, time starts at 0.
/** @type {reel.Scene} */
export default {
  duration: __duration__,
  build({ q, tl }) {
    tl.fromTo(q(".title"), { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "power2.out" }, 0);
  },
};
