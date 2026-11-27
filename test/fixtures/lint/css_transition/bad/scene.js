const fade = "opacity 1s";

export default {
  duration: 1,
  build({ root, q, gsap }) {
    root.querySelector("p").style.transition = "opacity 1s"; // expect
    root.querySelector("p").style.setProperty("transition-delay", "0.5s"); // expect
    root.querySelector("p").style.transition = fade; // expect
    gsap.set(q("p"), { transition: "opacity 1s" }); // expect
  },
};
