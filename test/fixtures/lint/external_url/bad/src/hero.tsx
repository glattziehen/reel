import confetti from "https://cdn.example.com/confetti.js"; // expect

export function Hero() {
  return (
    <div
      style={{
        backgroundImage: "url(https://example.com/sky.png)", // expect
        maskImage: 'image-set("https://example.com/mask.png" 1x)', // expect
      }}
    >
      <img src="https://example.com/logo.png" alt="" /> {/* expect */}
      {String(confetti)}
    </div>
  );
}
