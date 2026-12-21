// The live viewer `reel preview` serves: the video running in the user's
// browser, a transport and timeline, the latest check's findings, and review
// comments. Its own React, apart from the video's, which runs in the stage's iframe.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Session } from "./session.ts";
import { startTheme } from "./theme.ts";
import { App } from "./ui/app.tsx";
import css from "./ui/theme.css?inline";

// Before the styles land, so the first paint has the chosen colours.
startTheme();
const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const session = new Session();
const root = document.createElement("div");
// COSS UI's popups stack above the app's own layers.
root.className = "isolate h-full";
document.body.append(root);
// At once, not on React's schedule: the stage's iframe starts loading the video when mounted.
flushSync(() => createRoot(root).render(<App session={session} />));
