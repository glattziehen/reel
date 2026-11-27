export default {
  duration: 2.5,
  build({ q, tl }) {
    tl.from(q(".wrap"), { y: 40, duration: 2.5, ease: "none" }, 0);
  },
};
