export const expect = [
  { appearsBy: ".logo", at: 0.4 },
  { before: [".title", ".subtitle"] },
  { staysInFrame: ".card" },
  { keepsMoving: ".bg", maxStatic: 0.5 },
];

export default {
  duration: 2,
  build({ q, tl }) {
    tl.from(q(".logo"), { opacity: 0, duration: 0.2 }, 0.5)
      .from(q(".title"), { opacity: 0, duration: 0.2 }, 1)
      .from(q(".subtitle"), { opacity: 0, duration: 0.2 }, 0.5)
      .to(q(".card"), { x: 200, duration: 1, ease: "none" }, 0)
      .to(q(".bg"), { x: 200, duration: 0.5, ease: "none" }, 0);
  },
};
