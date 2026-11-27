export default {
  build({ q, tl }) {
    tl.fromTo(q("reel-scene")[2], { opacity: 0 }, { opacity: 1, duration: 2.4, ease: "none" }, 4.6);
  },
};
