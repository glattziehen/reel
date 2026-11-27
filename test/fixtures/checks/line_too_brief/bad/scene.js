export default {
  duration: 2,
  build({ q, tl }) {
    tl.set(q(".text"), { opacity: 1 }, 0.5).set(q(".text"), { opacity: 0 }, 0.8);
  },
};
