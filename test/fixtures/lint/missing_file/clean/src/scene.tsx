import "./styles.css";
import still from "./still.png";

export function Scene() {
  return (
    <div>
      <img src="/logo.png" alt="" />
      <img src="logo.png" alt="" />
      <img src={still} alt="" />
    </div>
  );
}
