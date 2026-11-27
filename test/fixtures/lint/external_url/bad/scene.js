import confetti from "https://esm.sh/canvas-confetti"; // expect

export default {
  duration: 1,
  async build() {
    await import(`https://esm.sh/d3`); // expect
    confetti();
  },
};
