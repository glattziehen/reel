export default {
  duration: 2,
  build({ q, tl }) {
    tl.fromTo(q(".bar"), { scaleX: 0 }, { scaleX: 1, duration: 2, ease: "none" }, 0);
  },
};
