export default {
  duration: 2,
  build(ctx) {
    const { q, tl } = ctx;
    tl.to(q(".box"), { left: 100, duration: 1 }); // expect
    tl.fromTo(q(".box"), { width: 10 }, { width: 200, duration: 1 }); // expect
    ctx.gsap.to(q(".box"), { css: { marginTop: 20 } }); // expect
    tl.from(q(".box"), { keyframes: [{ top: 0 }, { top: 50 }] }); // expect
    const vars = { height: "+=20", duration: 1 };
    tl.to(q(".box"), vars).to(q(".box"), { "margin-left": 10 }); // expect
    ctx.gsap.timeline().to(q(".box"), { keyframes: { "50%": { left: 10 } } }); // expect
    const frames = [{ top: 0 }, { top: 20 }];
    tl.to(q(".box"), { keyframes: frames }); // expect
  },
};
