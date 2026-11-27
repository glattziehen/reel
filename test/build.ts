import { createBuilder } from "vite";

/** Tests run the built CLI and serve the built runtime, so build both first. */
export default async function build(): Promise<void> {
  const builder = await createBuilder({ logLevel: "warn" });
  await builder.buildApp();
}
