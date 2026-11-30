import { Clip } from "reel";
import { Title } from "./title";
export function Chapter({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Clip frames={10}>{children}</Clip>
      <Clip frames={10}>
        <Title />
      </Clip>
      {[1, 2].map((n) => (
        <Clip key={n} frames={n}>
          <Title />
        </Clip>
      ))}
      <Clip frames={10}>
        {[1, 2].map((n) => (
          <Title key={n} />
        ))}
      </Clip>
    </>
  );
}
