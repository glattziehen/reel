import { chmod } from "node:fs/promises";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// `vite build --app` builds every environment: `ssr` is the CLI for Node,
// `client` the library projects import as "reel" together with the page
// runtime, `viewer` the live viewer `reel preview` serves. They write to
// separate directories so no build empties another's output.
export default defineConfig({
  builder: {},
  plugins: [
    // The viewer's stylesheet; no other build imports CSS through Vite.
    tailwindcss(),
    {
      // The build writes files without the executable bit. npm sets it on the
      // bin when it links the package, so a rebuild under a linked project
      // would leave `npx reel` failing with "Permission denied".
      name: "reel:executable-cli",
      applyToEnvironment: (environment) => environment.name === "ssr",
      async writeBundle(options) {
        await chmod(join(options.dir!, "reel.js"), 0o755);
      },
    },
  ],
  // The library's own JSX compiles to React's `jsx`, which every React
  // build has, however the build is started: the test setup builds in
  // development mode, which would emit `jsxDEV`, absent from React's
  // production build.
  oxc: { jsx: { runtime: "automatic", development: false } },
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
        // One file: the server sends it by name. React and Base UI make it
        // larger than Vite's warning size, which is for sites split into chunks.
        chunkSizeWarningLimit: 1024,
        // The bundled packages' licences, which their minified code no longer carries.
        license: { fileName: "licenses.md" },
        rolldownOptions: {
          input: { viewer: "src/viewer/main.tsx" },
          // Legal comments keep the notices of code copied into the viewer, such as COSS UI's.
          output: { entryFileNames: "[name].js", codeSplitting: false, comments: { legal: true } },
          // Base UI marks its modules "use client" for server rendering, which a
          // browser bundle has no use for.
          onLog(level, log, handler) {
            if (log.code !== "MODULE_LEVEL_DIRECTIVE") handler(level, log);
          },
        },
      },
    },
    client: {
      build: {
        outDir: "dist/lib",
        emptyOutDir: true,
        target: "chrome120",
        minify: false,
        // One build of all entries, so the library, the JSX runtime and the
        // page runtime share one copy of the frame store.
        lib: {
          entry: {
            index: "src/lib/index.ts",
            "jsx-runtime": "src/lib/jsx-runtime.ts",
            "jsx-dev-runtime": "src/lib/jsx-dev-runtime.ts",
            runtime: "src/runtime/index.ts",
          },
          formats: ["es"],
        },
        rolldownOptions: {
          // The project's own React; one copy for the video and the library.
          external: [/^react(-dom)?(\/|$)/],
          output: { entryFileNames: "[name].js", chunkFileNames: "chunks/[name]-[hash].js" },
        },
      },
    },
  },
});
