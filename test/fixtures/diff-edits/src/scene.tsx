import { Clip } from "reel";
// A clip rendered by a component: its caller may wrap it in a context provider.
export const Scene = () => (
  <Clip name="scene" frames={10}>
    <p>scene</p>
  </Clip>
);
