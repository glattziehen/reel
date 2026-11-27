export default {
  duration: 4,
  build({ root, q, tl }) {
    // Split the title into one span per letter, as animation libraries do.
    const title = root.querySelector(".title");
    title.innerHTML = [...title.textContent]
      .map((c) => (c === " " ? " " : `<span class="ch">${c}</span>`))
      .join("");
    tl.from(q(".ch"), { y: 120, opacity: 0, duration: 0.6, stagger: 0.05, ease: "power3.out" }, 0.2)
      .from(q(".subtitle"), { opacity: 0, y: 20, duration: 0.5 }, 1)
      .to(q(".card"), { scale: 1.04, duration: 4, ease: "none" }, 0);
  },
};
