// In-page image settling for capture: every image a frame shows is loaded,
// decoded and still before the frame is captured. See plan: Media: Images.
import type { Finding } from "../checks/findings.ts";
import { VERSION_PREFIX } from "./protocol.ts";
import { canonicalUrls } from "./resolve.ts";

export type Problem = Omit<Finding, "severity"> & { severity: "error" };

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

export function preload(url: string): Promise<boolean> {
  let loading = preloaded.get(url);
  if (loading === undefined) {
    loading = load(url);
    preloaded.set(url, loading);
  }
  return loading.loaded;
}

/** What reading an image file's bytes tells: whether it animates, and what an SVG references. */
type Inspection = { animated: boolean; external: string[] };

const inspections = new Map<string, Promise<Inspection>>();

/** Stylesheets reel adopts itself; they hold no author images. */
export const reelSheets = new WeakSet<CSSStyleSheet>();

/** The images of one module's shadow tree. */
export class ModuleImages {
  private readonly root: ShadowRoot;
  private readonly file: string;
  private observer: MutationObserver | undefined;

  /** Stops observing the module, which has left the page. */
  dispose(): void {
    this.observer?.disconnect();
    this.records = [];
  }
  /** Records the observer delivered between settles; none may be lost. */
  private records: MutationRecord[] = [];
  private images: (HTMLImageElement | SVGImageElement)[] = [];
  private readonly sheets = new WeakSet<CSSStyleSheet>();
  private readonly decoded = new WeakMap<Element, string>();
  private readonly reported = new Set<string>();

  constructor(root: ShadowRoot, file: string) {
    this.root = root;
    this.file = file;
  }

  /**
   * Waits until every image in the module can be painted: `<img>` and SVG
   * `<image>` decoded for the candidate the browser selected, and images from
   * stylesheets (linked, imported and adopted) and `style` attributes loaded
   * and decoded. Returns problems not reported before.
   */
  async settle(): Promise<Problem[]> {
    const pending: Promise<Problem[]>[] = [];
    if (this.observer === undefined) {
      // Discovery runs once per module; later frames look only at what changed.
      this.observer = new MutationObserver((records) => this.records.push(...records));
      this.observer.observe(this.root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["style"],
      });
      this.findImages();
      for (const element of this.root.querySelectorAll("[style]")) {
        this.preloadStyle(element, pending);
      }
    } else {
      const records = [...this.records, ...this.observer.takeRecords()];
      this.records = [];
      if (records.some((record) => record.type === "childList")) this.findImages();
      for (const record of records) {
        if (record.type === "attributes") this.preloadStyle(record.target as Element, pending);
      }
    }
    // New <style>, <link> or adopted sheets may appear at any seek; each is read once.
    for (const sheet of [...this.root.styleSheets, ...this.root.adoptedStyleSheets]) {
      if (!this.sheets.has(sheet) && !reelSheets.has(sheet)) this.preloadSheet(sheet, pending);
    }
    for (const image of this.images) this.decodeImage(image, pending);
    return (await Promise.all(pending)).flat();
  }

  private findImages(): void {
    this.images = [
      ...this.root.querySelectorAll<HTMLImageElement | SVGImageElement>("img, image"),
    ].filter((image) => image instanceof HTMLImageElement || image instanceof SVGImageElement);
  }

  private decodeImage(
    image: HTMLImageElement | SVGImageElement,
    pending: Promise<Problem[]>[],
  ): void {
    const html = image instanceof HTMLImageElement;
    if (html) {
      const candidates =
        image.hasAttribute("src") ||
        image.hasAttribute("srcset") ||
        image.parentElement instanceof HTMLPictureElement;
      if (!candidates) return;
      // A lazy image off screen would never load, and decode() would wait for it forever.
      if (image.loading === "lazy") image.loading = "eager";
    }
    const key = () => (html ? (image as HTMLImageElement).currentSrc : image.href.animVal);
    if (this.decoded.get(image) === key() && (!html || (image as HTMLImageElement).complete)) {
      return;
    }
    // Chromium implements decode() on SVG <image> too; TypeScript's DOM types lack it.
    pending.push(
      (image as HTMLImageElement).decode().then(
        () => {
          this.decoded.set(image, key());
          return this.inspect(absolute(key()), "image");
        },
        () => {
          this.decoded.set(image, key());
          // The candidate the browser selected, not the fallback src.
          return this.broken(
            absolute(key() || (html ? (image as HTMLImageElement).src : "")),
            "image",
          );
        },
      ),
    );
  }

  private preloadSheet(sheet: CSSStyleSheet, pending: Promise<Problem[]>[]): void {
    this.sheets.add(sheet);
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return;
    }
    const base = sheet.href ?? location.href;
    const visit = (list: CSSRuleList) => {
      for (const rule of list) {
        if (rule instanceof CSSImportRule) {
          if (rule.styleSheet !== null) this.preloadSheet(rule.styleSheet, pending);
          continue;
        }
        if (rule instanceof CSSFontFaceRule) continue;
        if ("style" in rule && rule.style instanceof CSSStyleDeclaration) {
          this.preloadDeclarations(rule.style, base, pending);
        }
        if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) visit(rule.cssRules);
      }
    };
    visit(rules);
  }

  private preloadStyle(element: Element, pending: Promise<Problem[]>[]): void {
    if (element instanceof HTMLElement || element instanceof SVGElement) {
      // mountModule made style attribute URLs absolute; script-set ones resolve against the page.
      this.preloadDeclarations(element.style, location.href, pending);
    }
  }

  private preloadDeclarations(
    style: CSSStyleDeclaration,
    base: string,
    pending: Promise<Problem[]>[],
  ): void {
    for (let i = 0; i < style.length; i++) {
      const name = style.item(i);
      const custom = name.startsWith("--");
      if (!custom && !IMAGE_PROPERTY.test(name)) continue;
      const value = style.getPropertyValue(name);
      if (!value.includes("url(")) continue;
      for (const raw of canonicalUrls(value)) {
        if (raw.startsWith("#") || raw.startsWith("data:")) continue;
        const url = URL.parse(raw, base)?.href;
        if (url === undefined) continue;
        // A custom property may hold a URL that is not an image, so only image properties report.
        pending.push(
          preload(url).then((ok) =>
            ok ? this.inspect(url, "CSS image") : custom ? [] : this.broken(url, "CSS image"),
          ),
        );
      }
    }
  }

  /** Findings for an image that animates, or an SVG image whose external files will not load. */
  private async inspect(url: string, what: string): Promise<Problem[]> {
    const path = projectPath(url);
    if (path === undefined || this.reported.has(`inspect:${url}`)) return [];
    this.reported.add(`inspect:${url}`);
    let inspection = inspections.get(url);
    if (inspection === undefined) {
      inspection = inspectFile(url);
      inspections.set(url, inspection);
    }
    const { animated, external } = await inspection;
    const problems: Problem[] = [];
    if (animated) {
      problems.push({
        code: "animated_image",
        severity: "error",
        file: this.file,
        message: `${what} ${path} is animated; the browser plays it on its own clock, so a frame would differ between captures at the same time`,
        fix: `convert it to a video and use <video src> (e.g. \`ffmpeg -i ${path} ${path.replace(/\.[^./]*$/, "")}.mp4\`), which reel shows frame by frame, or to a still image`,
      });
    }
    if (external.length > 0) {
      problems.push({
        code: "image_external_resource",
        severity: "error",
        file: this.file,
        message: `SVG ${what} ${path} references ${external.join(", ")}, which browsers never load for an SVG shown as an image`,
        fix: "inline the referenced files into the SVG as data: URLs, or put the SVG markup in scene.html",
      });
    }
    return problems;
  }

  /** A finding for an image that cannot be shown, once per URL. */
  private async broken(url: string, what: string): Promise<Problem[]> {
    if (url === "" || this.reported.has(url)) return [];
    this.reported.add(url);
    const path = projectPath(url);
    if (path === undefined) {
      // The request was blocked; reported here with the module that made it.
      return /^https?:/.test(url)
        ? [
            {
              code: "network_request_blocked",
              severity: "error",
              file: this.file,
              message: `blocked a request to ${url}; renders may only load files from the project`,
              fix: "download the file into the project (assets/ or vendor/) and reference it by a relative path",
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
          file: this.file,
          message: `${what} ${path} does not exist in the project`,
          fix: "add the file, or fix the path; it resolves against the module's directory",
        },
      ];
    }
    return [
      {
        code: "media_unreadable",
        severity: "error",
        file: this.file,
        message: `${what} ${path} cannot be decoded`,
        fix: "replace it with a PNG, JPEG, WebP, AVIF, GIF or SVG file the browser can decode",
      },
    ];
  }
}

/**
 * Reads the file once: its first bytes tell the format whatever its name;
 * the browser's own decoder counts the frames of a GIF, PNG, WebP or AVIF;
 * an SVG's text shows SMIL or CSS animation and references to other files.
 */
async function inspectFile(url: string): Promise<Inspection> {
  const none: Inspection = { animated: false, external: [] };
  const response = await fetch(url).catch(() => undefined);
  if (response === undefined || !response.ok) return none;
  const bytes = new Uint8Array(await response.arrayBuffer());
  const type = sniff(bytes);
  if (type === "image/svg+xml") {
    const text = new TextDecoder().decode(bytes);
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
    const animated = (decoder.tracks.selectedTrack?.frameCount ?? 1) > 1;
    decoder.close();
    return { animated, external: [] };
  } catch {
    return none;
  }
}

/** The MIME type of formats that can animate, from the file's magic bytes. */
function sniff(bytes: Uint8Array): string | undefined {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "image/avif";
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  if (head.startsWith("<?xml") || head.startsWith("<svg") || head.includes("<svg")) {
    return "image/svg+xml";
  }
  return undefined;
}

function absolute(url: string): string {
  return url === "" ? "" : (URL.parse(url, location.href)?.href ?? url);
}

/** The project-relative path of a same-origin URL; `undefined` for other hosts or no URL. */
export function projectPath(url: string): string | undefined {
  if (url === "") return undefined;
  const parsed = URL.parse(url, location.href);
  if (parsed === null || parsed.origin !== location.origin) return undefined;
  try {
    return decodeURIComponent(parsed.pathname.replace(VERSION_PREFIX, "")).replace(/^\//, "");
  } catch {
    return undefined;
  }
}
