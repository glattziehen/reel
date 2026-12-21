import type { Session } from "../session.ts";
import { CommentPop } from "./comment-pop.tsx";
import { Header } from "./header.tsx";
import { ShortcutsDialog } from "./shortcuts-dialog.tsx";
import { SidePanel } from "./side-panel.tsx";
import { StageArea } from "./stage-area.tsx";
import { Transport } from "./transport.tsx";

export function App({ session }: { session: Session }) {
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto]">
      <Header session={session} />
      <main className="grid min-h-0 grid-cols-[minmax(0,1fr)_clamp(340px,28vw,420px)] max-[860px]:grid-cols-1 max-[860px]:grid-rows-[minmax(200px,1fr)_minmax(120px,34vh)]">
        <StageArea session={session} />
        <SidePanel session={session} />
      </main>
      <Transport session={session} />
      <CommentPop annotator={session.annotator} />
      <ShortcutsDialog session={session} />
    </div>
  );
}
