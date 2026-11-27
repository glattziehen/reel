import { inject } from "vitest";
import { isolateTemp } from "./temp.ts";

declare module "vitest" {
  export interface ProvidedContext {
    tempRoot: string;
  }
}

isolateTemp(inject("tempRoot"));
