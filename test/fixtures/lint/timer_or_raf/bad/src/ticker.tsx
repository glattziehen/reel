import { useEffect, useState } from "react";

export function Ticker() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setCount((n) => n + 1), 100); // expect
    const late = setTimeout(() => setCount(0), 1000); // expect
    const frame = requestAnimationFrame(() => setCount(1)); // expect
    const later = window.setTimeout(() => setCount(2), 10); // expect
    return () => {
      clearInterval(id);
      clearTimeout(late);
      cancelAnimationFrame(frame);
      clearTimeout(later);
    };
  }, []);
  return <p>{count}</p>;
}
