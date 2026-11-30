import confetti from "https://cdn.example.com/confetti.js"; // expect

export function Hero() {
  return (
    <div
      style={{
        backgroundImage: "url(https://example.com/sky.png)", // expect
      }}
    >
      <img src="https://example.com/logo.png" alt="" /> {/* expect */}
      {String(confetti)}
    </div>
  );
}
