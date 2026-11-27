export default {
  duration: 1,
  build({ root }) {
    root.querySelector("p").style.transition = "opacity 1s"; // expect
    root.querySelector("p").style.setProperty("transition-delay", "0.5s"); // expect
  },
};
