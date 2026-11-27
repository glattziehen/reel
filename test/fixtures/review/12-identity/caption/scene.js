export default {
  duration: 2,
  build({ q, tl }) {
    // Cut on the left at first, on the right after 1 s.
    tl.set(q(".caption"), { x: -120 }, 0).set(q(".caption"), { x: 120 }, 1);
  },
};
