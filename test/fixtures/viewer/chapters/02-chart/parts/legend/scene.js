export default {
  duration: 1.5,
  build({ q, tl }) {
    tl.from(q("li"), { opacity: 0, x: 16, duration: 0.4, stagger: 0.2 }, 0);
  },
};
