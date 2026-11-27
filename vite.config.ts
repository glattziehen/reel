import { defineConfig } from "vite";

// `vite build --app` builds every environment: `ssr` is the CLI for Node,
// `client` the runtime for the page, `viewer` the live viewer `reel watch`
// serves. They write to separate directories so no build empties another's
// output.
export default defineConfig({
  builder: {},
  environments: {
    ssr: {
      build: {
        outDir: "dist/cli",
        emptyOutDir: true,
        target: "node24",
        ssr: true,
        minify: false,
        rolldownOptions: {
          input: { reel: "src/cli/main.ts" },
          // Each command is its own chunk, loaded when it runs.
          output: { entryFileNames: "[name].js", chunkFileNames: "chunks/[name]-[hash].js" },
        },
      },
    },
    viewer: {
      consumer: "client",
      build: {
        outDir: "dist/viewer",
        emptyOutDir: true,
        target: "chrome120",
        rolldownOptions: {
          input: { viewer: "src/viewer/app.ts" },
          output: { entryFileNames: "[name].js" },
        },
      },
    },
    client: {
      build: {
        outDir: "dist/runtime",
        emptyOutDir: true,
        target: "chrome120",
        rolldownOptions: {
          input: { runtime: "src/runtime/index.ts" },
          output: { entryFileNames: "[name].js" },
        },
      },
    },
  },
});
