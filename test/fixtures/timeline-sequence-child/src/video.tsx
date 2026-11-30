import { Clip, Reel, Sequence } from "reel";

function Title() {
  return <h1>Title</h1>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip frames={10}>
          <p>First</p>
        </Clip>
        <Title />
      </Sequence>
    </Reel>
  );
}
