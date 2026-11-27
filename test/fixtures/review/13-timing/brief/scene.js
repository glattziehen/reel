export default {
  duration: 3,
  build({ q, tl }) {
    tl.set(q("h1"), { opacity: 1 }, 1).set(q("h1"), { opacity: 0 }, 1.9);
  },
};
