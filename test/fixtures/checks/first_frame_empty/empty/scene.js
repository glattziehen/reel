export default {
  duration: 1,
  build({ q, tl }) {
    tl.from(q(".text"), { opacity: 0, duration: 0.5 }, 0);
  },
};
