// The production JSX factory, which carries no source positions: React's
// own. Vite's React plugin and TypeScript expect it beside the development
// one; TypeScript also reads the JSX types from here.
export { Fragment, jsx, jsxs } from "react/jsx-runtime";
export type { JSX } from "react/jsx-runtime";
