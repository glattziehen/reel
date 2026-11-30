// A spread style is judged where its transition is written.
const animated = { transition: "opacity 1s" }; // expect

export function Writes() {
  document.body.style.transition = "var(--fade)"; // expect
  document.body.style.setProperty("-webkit-transition", "opacity 2s"); // expect
  return <div {...{ style: animated }} />;
}
