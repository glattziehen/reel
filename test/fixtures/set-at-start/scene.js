// Captions switched by set(): the one at 0 must show on a fresh seek to 0.
export default {
  duration: 4,
  build({ q, tl }) {
    tl.set(q(".two"), { opacity: 0 }, 0)
      .set(q(".one"), { opacity: 0 }, 2)
      .set(q(".two"), { opacity: 1 }, 2)
      .to(q(".scene"), { y: -10, duration: 4, ease: "none" }, 0);
  },
};
