// Mount ids and their host elements, for code that runs in the page (probes,
// the viewer) and, through `window.__reel`, for the CLI's page.evaluate calls.

const hosts = new Map<string, HTMLElement>();
const ids = new WeakMap<Element, string>();

/** Forgets every mount, before the tree is described again after a re-mount. */
export function clearRegistry(): void {
  hosts.clear();
}

/** Records that the module mounted as `id` lives in `host`'s shadow root. */
export function register(id: string, host: HTMLElement): void {
  hosts.set(id, host);
  ids.set(host, id);
}

/** The element whose shadow root holds mount `id`. */
export function hostOf(id: string): HTMLElement | undefined {
  return hosts.get(id);
}

/**
 * The mount id of the module whose shadow tree holds `node`. A module's host
 * element sits in its parent's tree, so it belongs to the parent; nodes
 * outside every module (the page's stage) belong to none.
 */
export function mountOf(node: Node): string | undefined {
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? ids.get(root.host) : undefined;
}

/**
 * The elements a `(module, selector)` pair names, as `inspect`, findings and
 * `expect` write it: `:host` is the module's host element; any other selector
 * is matched inside the module's shadow root, where `:host > p` matches the
 * root's top-level paragraphs. Empty for an unknown module.
 */
export function resolve(id: string, selector: string): Element[] {
  const host = hosts.get(id);
  if (host === undefined) return [];
  if (selector === ":host") return [host];
  return host.shadowRoot === null ? [] : [...host.shadowRoot.querySelectorAll(selector)];
}
