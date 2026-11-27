export default {
  build({ q, tl }) {
    // The second chapter fades in over the first during their overlap.
    tl.fromTo(q("reel-scene")[1], { opacity: 0 }, { opacity: 1, duration: 0.6, ease: "none" }, 1.9);
  },
};
