import { gsap } from "gsap"; // expect
import "./vendor/gsap.min.js"; // expect

export default {
  duration: 1,
  async build() {
    await import("gsap/ScrollTrigger"); // expect
    gsap.registerPlugin();
  },
};
