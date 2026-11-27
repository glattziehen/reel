export default {
  duration: 16,
  build({ q, tl }) {
    tl.to(q(".text"), { x: 100, duration: 16, ease: "none" }, 0);
  },
};
