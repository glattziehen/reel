import { Clip } from "reel";
import logo from "./logo.png";
export const B = () => (
  <Clip name="inner" frames={5}>
    <img src={logo} />
  </Clip>
);
