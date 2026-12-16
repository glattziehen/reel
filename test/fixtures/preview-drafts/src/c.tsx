import { label } from "./shared";

// A path built at run time: no source names public/c.wav, the page places it in c.
const take = "c";

export function C() {
  return (
    <h1 className="title">
      {label("c")}
      <audio src={`/${take}.wav`} />
    </h1>
  );
}
