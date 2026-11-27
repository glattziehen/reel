export default {
  duration: 2,
  build({ q, tl }) {
    tl.from(q(".thanks"), { opacity: 0, scale: 0.96, duration: 0.6 }, 0);
    tl.from(q(".badge"), { opacity: 0, duration: 0.4 }, 0.5);
  },
};
