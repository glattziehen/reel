export default {
  duration: 2,
  build({ q, tl }) {
    tl.fromTo(q("img"), { y: 0 }, { y: 40, duration: 2, ease: "none" }, 0);
  },
};
