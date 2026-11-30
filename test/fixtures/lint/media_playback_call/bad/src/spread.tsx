// A spread sets autoPlay as an attribute would.
export function Spread() {
  return <video muted {...{ autoPlay: true }} />; // expect
}

export function nudge() {
  document.querySelector("video")!.currentTime++; // expect
}
