# reel

An agent video harness: a video is a React component whose output is a function of the frame, checked and rendered by a CLI.

## Stack

- Node 24, ESM only, TypeScript in strict mode. npm is the package manager.
- Vite bundles the CLI, the library (`src/lib`), the in-page runtime (`src/runtime`) and the viewer (`src/viewer`).
- The viewer's UI (`src/viewer/ui`) is React with Tailwind. Its base components in `src/viewer/ui/coss` are copied from COSS UI, cut to what the viewer uses. Playback, sound and comment logic stay in plain TypeScript in `src/viewer`.
- Vitest for tests, Oxlint for linting, Oxfmt for formatting, `tsc --noEmit` for types.
- Playwright (Chromium) and FFmpeg from `PATH`. No Python, no second runtime.
- Pixi provides Node and FFmpeg for development and CI (`pixi.toml`): run commands with `pixi run`, e.g. `pixi run npm run check`, or in `pixi shell`.
- Use current stable versions of every dependency. Check the registry; do not rely on remembered version numbers.
- Add a dependency only when writing the code yourself would be clearly worse. Prefer Node built-ins (`node:util` `parseArgs`, `node:fs/promises`, `node:child_process`).

## Commands

- During development, default to `npm test` for fast feedback. It runs real Chromium and FFmpeg. Do not mock them.
- When changing an end-to-end workflow or real-time playback, also run `npm run test:e2e`. To focus on one test file in any suite, use `npm run test:all -- test/frames.test.ts` with the relevant path.
- When changing performance-sensitive code, run `npm run bench` to check timing budgets. The manual render benchmark in `test/bench/` runs separately.
- For all tests without lint, formatting or type checks, run `npm run test:all`.
- Before opening or updating a PR, `npm run check` must pass. It runs lint, formatting checks, type checks and all three test groups. CI runs the same checks.
- `npm run build`: Vite build into `dist/`.

## Rules

- Write all code and instruction text from scratch. Copy nothing from HyperFrames or Remotion: no code, no skill text, no API names or signatures. Do not read their source while implementing the equivalent part.
- Speed is a requirement. A slow path is a bug: measure anything that captures frames, and state the numbers in the PR.
- Every finding uses the `Finding` schema and a code from `catalog` in `src/checks/findings.ts`.
- Every command supports `--json`.
- Tests assert behaviour through the CLI or a public function on a fixture project under `test/fixtures/`. Each finding code has a fixture that yields it and one that does not.
- Keep files small and named for what they hold.
- Comments say why, not what. No dead code, no compatibility shims: nothing is released yet.
- Stay inside your task. If code outside it needs a change, make the smallest one and call it out in the PR.

## Pull requests

- One PR per change, branched from `main`, titled by what it changes as a Conventional Commit (`feat: …`, `fix: …`, `docs: …`, `chore: …`; `feat!:` for a breaking change). PRs are squash-merged, so the title becomes the commit that `CHANGELOG.md` and the next version are made from.
- The description states what the change must do and the output that shows it does.
