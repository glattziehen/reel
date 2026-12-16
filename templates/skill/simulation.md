Read this when a simulation depends on previous frames.

## State that builds up

When each frame's state follows from the frame before (a queue that fills and drains, a running total, particles that bump), first look for a formula of the frame: one person served every 30 frames is `Math.floor(frame / 30)` served. Otherwise step through the whole clip once at module scope and keep every frame's state in an array; each frame reads its own entry, in whatever order reel renders them, and the steps run once per browser rather than once per frame.

```tsx
// src/scenes/queue.tsx
import { random, useFrame } from "reel";

type Person = { id: number; x: number };
type State = { line: Person[]; served: number; arrived: number };

const FRAMES = 240; // the clip's length
const DESK = 1440;

// Frame f's state from frame f − 1's, as a new object: changing the old one would change every entry.
function step({ line, served, arrived }: State, f: number): State {
  if (random(`arrive ${f}`) < 0.06) line = [...line, { id: arrived++, x: 0 }];
  if (f % 30 === 0 && line.length > 0) {
    line = line.slice(1);
    served++;
  }
  // Each person moves a quarter of the way to their place in line every frame.
  line = line.map((person, i) => ({ ...person, x: person.x + (DESK - i * 130 - person.x) * 0.25 }));
  return { line, served, arrived };
}

const states: State[] = [{ line: [], served: 0, arrived: 0 }];
for (let f = 1; f < FRAMES; f++) states.push(step(states[f - 1]!, f));

export function Queue() {
  const state = states[Math.min(Math.floor(useFrame()), FRAMES - 1)]!;
  return (
    <div style={{ position: "relative", height: "100%", background: "#0f172a", color: "white" }}>
      <h2 style={{ position: "absolute", left: 240, top: 160, margin: 0, fontSize: 100 }}>Served: {state.served}</h2>
      <div style={{ position: "absolute", left: DESK + 120, top: 420, width: 40, height: 240, background: "#38bdf8" }} />
      {state.line.map((person) => (
        <div key={person.id} style={{ position: "absolute", left: person.x, top: 480, width: 100, height: 120, borderRadius: 50, background: "#f472b6" }} />
      ))}
    </div>
  );
}
```

- Draw chance from `random(seed)` with the step's frame in the seed, never `Math.random()`.
- Index with `Math.floor(frame)`, clamped to the last entry: a render above the video's fps asks for frames such as 12.5.
- Easing inside the step, as `x` does here, makes motion smooth without `progress`: the state holds where each thing is drawn, not only where it belongs.
