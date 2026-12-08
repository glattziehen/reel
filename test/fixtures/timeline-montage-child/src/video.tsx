import { Clip, Reel, Montage } from "reel";

function Title() {
  return <h1>Title</h1>;
}

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Montage>
        <Clip frames={10}>
          <p>First</p>
        </Clip>
        <Title />
      </Montage>
    </Reel>
  );
}
