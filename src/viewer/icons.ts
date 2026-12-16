// Lucide icons for the viewer's buttons, sized and coloured by the stylesheet.
import { createElement, type IconNode } from "lucide";

export { Copy, MessageSquarePlus, Pause, Play, Trash2 } from "lucide";

export function icon(node: IconNode): SVGElement {
  return createElement(node, { class: "icon", "aria-hidden": "true" });
}

/** Replaces `button`'s content with `node`'s icon and `text`. */
export function setLabel(button: HTMLElement, node: IconNode, text: string): void {
  button.replaceChildren(icon(node), text);
}
