import { defineConfig } from "vite";

// `vite build --app` builds both environments: `ssr` is the CLI for Node,
// `client` the runtime for the page. They write to separate directories so
// neither build empties the other's output.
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
