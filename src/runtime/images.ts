// In-page image settling for capture: every image a frame shows is loaded,
// decoded and still before the frame is captured. See plan: Media: Images.
import type { PageFinding } from "./index.ts";

const IMAGE_PROPERTY =
  /^(?:background(?:-image)?|(?:-webkit-)?mask(?:-image)?|border-image(?:-source)?|list-style(?:-image)?|content)$/;

/** An image loading outside the tree; `loaded` resolves to whether it decoded. */
export type Loading = { url: string; image: HTMLImageElement; loaded: Promise<boolean> };

export function load(url: string): Loading {
  const image = new Image();
  image.src = url;
  return {
    url,
    image,
    loaded: image.decode().then(
      () => true,
      () => false,
    ),
  };
}

/**
 * Images from stylesheets and `style` attributes by absolute URL, kept
 * referenced so the memory cache keeps them: a style that later points at
 * one paints it at once. Bounded by the project's own image files.
 */
const preloaded = new Map<string, Loading>();

function preload(url: string): Promise<boolean> {
  let loading = preloaded.get(url);
  if (loading === undefined) {
    loading = load(url);
    preloaded.set(url, loading);
  }
  return loading.loaded;
}

/**
 * What reading an image file's bytes tells: whether it animates, what an
 * SVG references, and for a GIF, PNG, WebP or AVIF of several frames the
 * browser's decoder over them, which `src/runtime/animated.ts` shows frame
 * by frame in an `<img>`.
 */
export type ImageFile = { animated: boolean; external: string[]; decoder?: ImageDecoder };

/** Stylesheets reel adopts itself; they hold no author images. */
export const reelSheets = new WeakSet<CSSStyleSheet>();

/** Where a finding points: the JSX line or stylesheet, and the innermost named clip. */
type Origin = Pick<PageFinding, "file" | "line" | "clip">;

type Image = HTMLImageElement | SVGImageElement;

/**
 * The images of the video's tree: `<img>`, SVG `<image>`, and every `url()`
 * in an image property of the page's stylesheets and of `style` attributes.
 * Discovery runs once; later settles look only at what a mutation changed.
 */
export class PageImages {
  /** Records the observer delivered between settles; none may be lost. */
  private records: MutationRecord[] = [];
  private readonly observer: MutationObserver;
  private readonly images = new Set<Image>();
  private readonly sheets = new WeakSet<CSSStyleSheet>();
  private readonly decoded = new WeakMap<Element, string>();
  private readonly reported = new Set<string>();
  private discovered = false;

  /** `root` is the project directory with a trailing `/`, cut from stylesheet paths. */
  constructor(
    private readonly container: HTMLElement,
    private readonly root: string,
  ) {
    this.observer = new MutationObserver((records) => this.records.push(...records));
    this.observer.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style"],
    });
  }

  /**
   * Waits until every image the current frame shows can be painted: `<img>`
   * and SVG `<image>` decoded for the candidate the browser selected, and
   * images from stylesheets and `style` attributes loaded and decoded.
   * Returns findings not reported before.
   */
  async settle(): Promise<PageFinding[]> {
    const pending: Promise<PageFinding[]>[] = [];
    const records = [...this.records, ...this.observer.takeRecords()];
    this.records = [];
    if (!this.discovered) {
      this.discovered = true;
      this.addImages(this.container);
      for (const element of this.container.querySelectorAll("[style]")) {
        this.preloadStyle(element, pending);
      }
    } else {
      const styled = new Set<Element>();
      for (const record of records) {
        if (record.type === "attributes") {
          styled.add(record.target as Element);
          continue;
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          this.addImages(node);
          // React sets a new element's style before it enters the tree: no attribute record.
          if (node.hasAttribute("style")) styled.add(node);
          for (const element of node.querySelectorAll("[style]")) styled.add(element);
        }
      }
      for (const element of styled) this.preloadStyle(element, pending);
    }
    // New <style> or adopted sheets may appear at any seek; each is read once.
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
      if (!this.sheets.has(sheet) && !reelSheets.has(sheet)) {
        this.preloadSheet(sheet, this.sheetOrigin(sheet), pending);
      }
    }
    for (const image of this.images) {
      if (image.isConnected) this.decodeImage(image, pending);
      else this.images.delete(image);
    }
    return (await Promise.all(pending)).flat();
  }

  private addImages(node: Element): void {
    if (node.matches("img, image")) this.images.add(node as Image);
    for (const image of node.querySelectorAll<Image>("img, image")) this.images.add(image);
  }

  private decodeImage(image: Image, pending: Promise<PageFinding[]>[]): void {
    const html = image instanceof HTMLImageElement;
    if (!html && !(image instanceof SVGImageElement)) return;
    const key = () => (html ? image.currentSrc : image.href.animVal);
    if (this.decoded.get(image) === key() && (!html || image.complete)) return;
    if (html) {
      const candidates =
        image.hasAttribute("src") ||
        image.hasAttribute("srcset") ||
        image.parentElement instanceof HTMLPictureElement;
      if (!candidates) return;
    }
    // A hidden clip's image waits until a frame shows it.
    if (!image.checkVisibility()) return;
    // decode() waits for a lazy image forever.
    if (html && image.loading === "lazy") image.loading = "eager";
    const origin = elementOrigin(image);
    // Chromium implements decode() on SVG <image> too; TypeScript's DOM types lack it.
    pending.push(
      (image as HTMLImageElement).decode().then(
        () => {
          this.decoded.set(image, key());
          return this.inspect(absolute(key()), "image", origin, html);
        },
        () => {
          this.decoded.set(image, key());
          // The candidate the browser selected, not the fallback src.
          const url = key() || (html ? image.src : "");
          return this.broken(absolute(url), "image", origin);
        },
      ),
    );
  }

  private preloadSheet(
    sheet: CSSStyleSheet,
    origin: Origin,
    pending: Promise<PageFinding[]>[],
  ): void {
    this.sheets.add(sheet);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return;
    }
    const base = sheet.href ?? document.baseURI;
    const visit = (list: CSSRuleList) => {
      for (const rule of list) {
        if (rule instanceof CSSImportRule) {
          if (rule.styleSheet !== null) this.preloadSheet(rule.styleSheet, origin, pending);
          continue;
        }
        if (rule instanceof CSSFontFaceRule) continue;
        if ("style" in rule && rule.style instanceof CSSStyleDeclaration) {
          this.preloadDeclarations(rule.style, base, origin, pending);
        }
        if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) visit(rule.cssRules);
      }
    };
    visit(rules);
  }

  private preloadStyle(element: Element, pending: Promise<PageFinding[]>[]): void {
    // React writes `style` on every frame an inline style animates; most hold no URL.
    if (!(element.getAttribute("style") ?? "").includes("url(")) return;
    if (element instanceof HTMLElement || element instanceof SVGElement) {
      this.preloadDeclarations(element.style, document.baseURI, elementOrigin(element), pending);
    }
  }

  private preloadDeclarations(
    style: CSSStyleDeclaration,
    base: string,
    origin: Origin,
    pending: Promise<PageFinding[]>[],
  ): void {
    for (let i = 0; i < style.length; i++) {
      const name = style.item(i);
      const custom = name.startsWith("--");
      if (!custom && !IMAGE_PROPERTY.test(name)) continue;
      const value = style.getPropertyValue(name);
      if (!value.includes("url(")) continue;
      for (const raw of cssUrls(value)) {
        if (raw.startsWith("#") || raw === "") continue;
        const url = URL.parse(raw, base)?.href;
        if (url === undefined) continue;
        // A custom property may hold a URL that is not an image, so only image properties report.
        pending.push(
          preload(url).then((ok) =>
            ok
              ? this.inspect(url, "CSS image", origin)
              : custom
                ? []
                : this.broken(url, "CSS image", origin),
          ),
        );
      }
    }
  }

  /** The project file of a stylesheet Vite injected, as its `data-vite-dev-id` names it. */
  private sheetOrigin(sheet: CSSStyleSheet): Origin {
    const id =
      sheet.ownerNode instanceof Element ? sheet.ownerNode.getAttribute("data-vite-dev-id") : null;
    if (id === null) return {};
    return { file: id.startsWith(this.root) ? id.slice(this.root.length) : id };
  }

  /**
   * Findings for an image that animates where reel cannot show it frame by
   * frame, or an SVG image whose external files will not load. `inImg`: an
   * `<img>`, whose GIF, PNG, WebP or AVIF frames `src/runtime/animated.ts` shows.
   */
  private async inspect(
    url: string,
    what: string,
    origin: Origin,
    inImg = false,
  ): Promise<PageFinding[]> {
    // Vite inlines a small imported file as a data: URL; its bytes are checked all the same.
    const path = url.startsWith("data:") ? "inlined into the page" : pathOf(url);
    const key = `inspect:${inImg ? "img:" : ""}${url}`;
    if (path === undefined || this.reported.has(key)) return [];
    this.reported.add(key);
    const { animated, external, decoder } = await readImage(url);
    const findings: PageFinding[] = [];
    if (animated && !(inImg && decoder !== undefined)) {
      findings.push({
        code: "animated_image",
        severity: "error",
        ...origin,
        message: `${what} ${path} is animated; the browser plays it on its own clock, so a frame would differ between captures of the same frame`,
        fix:
          decoder === undefined
            ? "animate the SVG's markup from the frame in the component (JSX), or convert it to a video shown with <video src>, which reel shows frame by frame"
            : "show it with <img src>, which reel steps frame by frame, or convert it to a video shown with <video src>",
      });
    }
    if (external.length > 0) {
      findings.push({
        code: "image_external_resource",
        severity: "error",
        ...origin,
        message: `SVG ${what} ${path} references ${external.join(", ")}, which browsers never load for an SVG shown as an image`,
        fix: "inline the referenced files into the SVG as data: URLs, or put the SVG markup in the component as JSX",
      });
    }
    return findings;
  }

  /** A finding for an image that cannot be shown, once per URL. */
  private async broken(url: string, what: string, origin: Origin): Promise<PageFinding[]> {
    if (url === "" || this.reported.has(url)) return [];
    this.reported.add(url);
    const path = pathOf(url);
    if (path === undefined) {
      return /^https?:/.test(url)
        ? [
            {
              code: "network_request_blocked",
              severity: "error",
              ...origin,
              message: blockedMessage(url),
              fix: BLOCKED_FIX,
            },
          ]
        : [];
    }
    const response = await fetch(url, { method: "HEAD" }).catch(() => undefined);
    if (response?.status === 404 || response?.status === 403) {
      return [
        {
          code: "missing_file",
          severity: "error",
          ...origin,
          message: `${what} ${path} does not exist in the project`,
          fix: "add the file, or fix the path: import it, or put it in public/ and use its path from there",
        },
      ];
    }
    return [
      {
        code: "media_unreadable",
        severity: "error",
        ...origin,
        message: `${what} ${path} cannot be decoded`,
        fix: "replace it with a PNG, JPEG, WebP, AVIF, GIF or SVG file the browser can decode",
      },
    ];
  }
}

/** The message the network layer gives a blocked request, so the two agree. */
export const blockedMessage = (url: string): string =>
  `blocked a request to ${url}; renders may only load files from the project`;

export const BLOCKED_FIX =
  "download the file into the project (public/, or next to the component that imports it) and reference it from there";

/** The JSX line that drew `element`, and the innermost named clip around it. */
export function elementOrigin(element: Element): Origin {
  const source = element.closest<HTMLElement | SVGElement>("[data-reel-src]")?.dataset["reelSrc"];
  const clip = element.closest<HTMLElement>("[data-reel-name]")?.dataset["reelName"];
  const match = source === undefined ? null : /^(.*):(\d+)$/.exec(source);
  return {
    ...(match === null ? {} : { file: match[1]!, line: Number(match[2]) }),
    ...(clip === undefined ? {} : { clip }),
  };
}

/** Image files by absolute URL, each read once. */
const files = new Map<string, Promise<ImageFile>>();

/**
 * Reads the file at `url`, a same-origin or `data:` URL, once: its first
 * bytes tell the format whatever its name; the browser's own decoder counts
 * the frames of a GIF, PNG, WebP or AVIF; an SVG's text shows SMIL or CSS
 * animation and references to other files.
 */
export function readImage(url: string): Promise<ImageFile> {
  let file = files.get(url);
  if (file === undefined) {
    file = readFile(url);
    files.set(url, file);
  }
  return file;
}

async function readFile(url: string): Promise<ImageFile> {
  const none: ImageFile = { animated: false, external: [] };
  const response = await fetch(url).catch(() => undefined);
  if (response === undefined || !response.ok) return none;
  const bytes = new Uint8Array(await response.arrayBuffer());
  const type = sniff(bytes);
  if (type === "image/svg+xml") {
    const text = new TextDecoder(textEncoding(bytes)).decode(bytes);
    const external = new Set<string>();
    for (const match of text.matchAll(/(?:href\s*=\s*["']|url\(\s*["']?)([^"')\s]+)/g)) {
      const target = match[1]!;
      if (target.startsWith("#") || target.startsWith("data:")) continue;
      external.add(target);
    }
    const animated = /<(?:animate|animateTransform|animateMotion|set)\b|@keyframes/.test(text);
    return { animated, external: [...external] };
  }
  if (type === undefined || typeof ImageDecoder === "undefined") return none;
  try {
    const decoder = new ImageDecoder({ data: bytes, type });
    // The track list fills only once the header is parsed; the frame count once all data is.
    await decoder.tracks.ready;
    await decoder.completed;
    if ((decoder.tracks.selectedTrack?.frameCount ?? 1) > 1) {
      return { animated: true, external: [], decoder };
    }
    decoder.close();
    return none;
  } catch {
    return none;
  }
}

/** The encoding an XML file's byte order mark names; UTF-8 without one. */
function textEncoding(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return "utf-8";
}

/** The MIME type of formats that can animate, from the file's magic bytes. */
function sniff(bytes: Uint8Array): string | undefined {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp") {
    // The major brand, then the compatible ones after the minor version, as browsers read them.
    const size = Math.min(bytes.length, new DataView(bytes.buffer, bytes.byteOffset).getUint32(0));
    for (let at = 8; at + 4 <= size; at += at === 8 ? 8 : 4) {
      if (/^avi[fs]$/.test(ascii(at, at + 4))) return "image/avif";
    }
  }
  const head = new TextDecoder(textEncoding(bytes)).decode(bytes.subarray(0, 1024)).trimStart();
  if (head.startsWith("<?xml") || head.includes("<svg")) {
    return "image/svg+xml";
  }
  return undefined;
}

/**
 * Every `url(…)` in a declared value. The CSSOM double-quotes the URLs of
 * registered properties, but keeps a custom property's value as written:
 * single-quoted or unquoted.
 */
function cssUrls(css: string): string[] {
  const urls: string[] = [];
  let i = 0;
  while (i < css.length) {
    if (css[i] === '"' || css[i] === "'") {
      i = stringEnd(css, i);
    } else if (css.startsWith("url(", i)) {
      let start = i + 4;
      while (/\s/.test(css[start] ?? "")) start++;
      const quote = css[start];
      if (quote === '"' || quote === "'") {
        const end = stringEnd(css, start);
        urls.push(unescapeCss(css.slice(start + 1, end - 1)));
        i = end;
      } else {
        const end = css.indexOf(")", start);
        const stop = end < 0 ? css.length : end;
        urls.push(unescapeCss(css.slice(start, stop).trim()));
        i = stop;
      }
    } else {
      i++;
    }
  }
  return urls;
}

/** Index just past the quoted string that starts at `start`. */
function stringEnd(css: string, start: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < css.length) {
    if (css[i] === "\\") i += 2;
    else if (css[i] === quote) return i + 1;
    else i++;
  }
  return css.length;
}

function unescapeCss(text: string): string {
  return text.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|([\s\S]))/g, (_, hex?: string, char?: string) =>
    hex === undefined ? (char ?? "") : String.fromCodePoint(Number.parseInt(hex, 16)),
  );
}

function absolute(url: string): string {
  return url === "" ? "" : (URL.parse(url, document.baseURI)?.href ?? url);
}

/**
 * The path of a same-origin URL as the page requested it, without its
 * leading `/`: a project file, or one in `public/`. `undefined` for another
 * host or no URL.
 */
export function pathOf(url: string): string | undefined {
  if (url === "") return undefined;
  const parsed = URL.parse(url, document.baseURI);
  if (parsed === null || parsed.origin !== location.origin) return undefined;
  try {
    return decodeURIComponent(parsed.pathname).replace(/^\//, "");
  } catch {
    return undefined;
  }
}
