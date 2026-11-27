export default {
  duration: 1,
  build({ root, q, tl, gsap }) {
    const timeline = gsap.timeline({ paused: true });
    timeline.to(q(".box"), { opacity: 1, duration: 1 });
    const animation = root.querySelector(".box").animate([{ opacity: 0 }, { opacity: 1 }], 1000);
    animation.pause();
    const player = { play() {}, currentTime: 0 };
    return {
      seek(t) {
        timeline.play();
        timeline.pause();
        tl.pause();
        player.play();
        player.currentTime = t;
        animation.currentTime = t * 1000;
        timeline.seek(t);
      },
    };
  },
};
