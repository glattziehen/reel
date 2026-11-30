import { ease, lerp, progress, useFrame } from "reel";

const ITEMS = ["Faster renders", "Fewer steps", "Checks that point at the line"];

export function List() {
  const frame = useFrame();
  return (
    <div className="list">
      <h2>What changed</h2>
      <ul>
        {ITEMS.map((item, i) => {
          const p = progress(frame, 15 + i * 20, 30 + i * 20, ease.out);
          return (
            <li key={item} style={{ opacity: p, translate: `${lerp(-40, 0, p)}px 0` }}>
              {item}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
