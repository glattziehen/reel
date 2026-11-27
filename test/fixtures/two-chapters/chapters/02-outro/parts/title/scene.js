export default {
  duration: 1,
  build({ q, tl }) {
    tl.fromTo(q(".bar"), { scaleX: 0 }, { scaleX: 1, duration: 1, ease: "none" }, 0);
  },
};
