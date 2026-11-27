// A module: its length in seconds and a `build` that adds tweens to the paused
// GSAP timeline `tl`. reel seeks that timeline, and the CSS animations in
// scene.html, to every frame's time. Use `random`, never Math.random: it
// returns the same sequence on every load.
/** @type {reel.Scene} */
export default {
  duration: 3,
  build({ root, q, tl, random, width, height }) {
    const dots = root.querySelector(".dots");
    for (let i = 0; i < 24; i++) {
      const dot = document.createElement("div");
      dot.className = "dot";
      dot.style.left = `${Math.round(random() * (width - 24))}px`;
      dot.style.top = `${Math.round(random() * (height - 24))}px`;
      dots.append(dot);
    }

    tl.fromTo(
      q(".title"),
      { y: 80, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.8, ease: "power3.out" },
      0,
    )
      .fromTo(
        q(".dot"),
        { scale: 0 },
        { scale: 1, duration: 0.5, stagger: 0.04, ease: "back.out(2)" },
        0.2,
      )
      .fromTo(q(".bar"), { scaleX: 0 }, { scaleX: 1, duration: 3, ease: "none" }, 0);
  },
};
