import "./absent.css"; // expect
import still from "./still.png"; // expect

export function Scene() {
  return (
    <div>
      <img src="/missing.png" alt="" /> {/* expect */}
      <img src="logo.png" alt="" /> {/* expect */}
      <img src={still} alt="" />
    </div>
  );
}
