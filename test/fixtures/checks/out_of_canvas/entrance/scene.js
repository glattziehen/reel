export default {
  duration: 2,
  build({ q, tl }) {
    tl.from(q(".text"), { x: -120, duration: 1.2, ease: "none" }, 0);
  },
};
