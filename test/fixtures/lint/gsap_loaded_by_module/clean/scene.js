import { ease } from "./lib/gsap-helpers.js";

// import { gsap } from "gsap";
export default {
  duration: 1,
  build({ q, tl, gsap }) {
    tl.to(q("p"), { opacity: 0, ease, duration: gsap.utils.clamp(0, 1, 2) });
  },
};
