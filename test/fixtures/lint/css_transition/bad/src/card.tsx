import { useEffect, useRef } from "react";

export function Card() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current!.style.transition = "transform 1s"; // expect
    ref.current!.style.setProperty("transition-duration", "500ms"); // expect
    document.body.style.WebkitTransition = "opacity 1s"; // expect
  }, []);
  return (
    <div
      ref={ref}
      style={{
        transition: "opacity 300ms", // expect
        WebkitTransitionDuration: "1s", // expect
      }}
    />
  );
}
