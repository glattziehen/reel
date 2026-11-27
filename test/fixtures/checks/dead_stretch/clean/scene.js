export default {
  duration: 4,
  build({ q, tl }) {
    tl.to(q(".text"), { x: 40, duration: 4, ease: "none" }, 0);
  },
};
