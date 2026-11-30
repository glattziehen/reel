// Types for what a project imports besides code. A script, not a module, so
// its declarations are global; a project's tsconfig.json loads them with
// "types": ["reel/client"].

// A CSS file is imported for its side effect.
declare module "*.css";
