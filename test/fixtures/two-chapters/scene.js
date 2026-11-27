// No duration: the root ends where its sequence ends. The outro fades in over
// the 0.5 s it shares with the intro.
export default {
  build({ q, tl }) {
    tl.fromTo(q(".outro"), { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "none" }, 1.5);
  },
};
