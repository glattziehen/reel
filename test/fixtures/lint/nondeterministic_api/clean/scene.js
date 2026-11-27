// Date.now() and Math.random() in a comment are not calls.
const label = "performance.now() and Math.random()";
const clock = { now: () => 0 };

export default {
  duration: 1,
  build({ root, random }) {
    // A local named like the global is not the global.
    const performance = { now: () => 1 };
    // Fixed arguments make a constant date: allowed.
    const launch = new Date(2020, 0, 1);
    const parsed = new Date("2020-01-01T00:00:00Z");
    root.querySelector("p").textContent = [
      label,
      performance.now(),
      launch.getFullYear(),
      parsed.getTime(),
      random(),
      clock.now(),
      Math.floor(1.5),
    ].join(" ");
  },
};
