// From 1 s a still of the frame, pixel for pixel, covers the live title.
export default {
  duration: 2,
  build({ q, tl }) {
    tl.set(q(".still"), { opacity: 1 }, 1);
  },
};
