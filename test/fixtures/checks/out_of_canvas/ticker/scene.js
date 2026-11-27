export default {
  duration: 2,
  build({ q, tl }) {
    tl.to(q(".text"), { x: -50, duration: 2, ease: "none" }, 0);
  },
};
