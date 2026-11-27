const now = performance.now; // expect
const { random } = Math; // expect
const perf = window.performance;
const D = Date;
const { Math: { random: pick } } = globalThis; // expect

export default {
  duration: 1,
  build({ root }) {
    const started = Date.now(); // expect
    const stamp = new Date(); // expect
    const text = Date(); // expect
    const aliased = new D; // expect
    const p = root.querySelector("p");
    p.textContent = `${started} ${stamp} ${text} ${aliased} ${now()} ${random()} ${pick()}`;
    p.dataset.at = String(perf.now()); // expect
    p.dataset.r = String(globalThis["Math"]["random"]()); // expect
  },
};
