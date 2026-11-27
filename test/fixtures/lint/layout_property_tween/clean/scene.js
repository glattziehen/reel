export default {
  duration: 2,
  build({ q, tl, root }) {
    tl.to(q(".box"), { x: 100, scale: 2, duration: 1 });
    const state = { width: 0 };
    tl.to(state, { width: 100, duration: 1 });
    tl.to(q("rect"), { attr: { width: 100 }, duration: 1 });
    tl.set(q(".box"), { left: 10 });
    root.querySelector(".box").style.left = "10px";
    const chart = { to() {} };
    chart.to(q(".box"), { left: 10 });
  },
};
