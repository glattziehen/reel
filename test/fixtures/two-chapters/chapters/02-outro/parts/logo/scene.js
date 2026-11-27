export default {
  duration: 1.5,
  build({ q, tl }) {
    tl.fromTo(q("img"), { rotation: 0 }, { rotation: 90, duration: 1.5, ease: "none" }, 0);
  },
};
