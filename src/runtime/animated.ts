// Animated GIF, APNG, WebP and AVIF in an <img>: each shows the frame for the
// time since its clip's first frame instead of playing on the browser's clock.
// Capture and the viewer's live page both step them on every seek. See plan:
// Media: Animated images.
import { loopFrameAt } from "./frames.ts";
import { elementOrigin, load, pathOf, readImage, reelSheets, type Loading } from "./images.ts";
import type { PageFinding } from "./index.ts";

/**
 * Browsers show a GIF frame of 10 ms or less for 100 ms; the decoder
 * reports the file's own delay, in whole microseconds, so reel applies the
 * rule itself.
 */
const SHORT_DELAY_US = 10_000;
const SHORT_DELAY = 0.1;

/** An animated image file: its frames' times, and each frame as an image URL, made when first shown. */
class Animation {
  private readonly frames = new Map<number, Promise<Loading>>();

  private constructor(
    private readonly decoder: ImageDecoder,
    /** Each frame's start in seconds from the first, ascending. */
    readonly pts: number[],
    /** When the last frame stops: one loop's length. */
    readonly end: number,
    /** A frame's width in pixels, for the density of the `<img>`'s selected candidate. */
    readonly width: number,
  ) {}

  /** Reads every frame's delay; the decoder tells it only with the decoded frame. */
  static async of(decoder: ImageDecoder): Promise<Animation> {
    const count = decoder.tracks.selectedTrack!.frameCount;
    const pts: number[] = [];
    let end = 0;
    let width = 0;
    for (let frameIndex = 0; frameIndex < count; frameIndex++) {
      const { image } = await decoder.decode({ frameIndex });
      const delay = image.duration ?? 0;
      width = image.displayWidth;
      image.close();
      pts.push(end);
      end += delay <= SHORT_DELAY_US ? SHORT_DELAY : delay / 1e6;
    }
    return new Animation(decoder, pts, end, width);
  }

  /**
   * Frame `index`, composed by the browser's decoder as it would paint it,
   * as a decoded PNG behind a `blob:` URL. Kept for the page's life: a
   * looping image shows each frame again.
   */
  frame(index: number): Promise<Loading> {
    let frame = this.frames.get(index);
    if (frame === undefined) {
      frame = this.draw(index);
      this.frames.set(index, frame);
    }
    return frame;
  }

  private async draw(index: number): Promise<Loading> {
    const { image } = await this.decoder.decode({ frameIndex: index });
    const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    image.close();
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const loading = load(URL.createObjectURL(blob));
    if (!(await loading.loaded)) throw new Error(`cannot show frame ${index} of an animated image`);
    return loading;
  }
}

/**
 * Animations by absolute URL; `null` once an image is known not to animate
 * or not to be readable, which a seek then skips at the cost of one lookup.
 */
const animations = new Map<string, Promise<Animation | null> | null>();

function animationOf(url: string): Promise<Animation | null> | null {
  let animation = animations.get(url);
  if (animation === undefined) {
    // A file on another host is blocked; the image check reports it.
    const readable = url.startsWith("data:") || pathOf(url) !== undefined;
    animation = !readable
      ? null
      : readImage(url)
          .then(({ decoder }) => (decoder === undefined ? null : Animation.of(decoder)))
          .then((known) => {
            if (known === null) animations.set(url, null);
            return known;
          });
    animations.set(url, animation);
  }
  return animation;
}

/** One `<img>` being stepped: the rule that paints its frame and the frame it shows. */
type Stepped = { rule: CSSStyleRule; shown?: Loading; density?: number };

/**
 * Steps every animated `<img>` in the tree. Each gets a `data-reel-image`
 * id and a rule in an adopted sheet, `img[data-reel-image="2"] { content:
 * url(blob:…) !important }`, which Chromium paints instead of the file's own
 * animation, under the element's own box and styles. Elements are read on
 * every seek, so one that mounts later or changes its `src` is stepped too.
 */
export class AnimatedImages {
  private readonly sheet = new CSSStyleSheet();
  private readonly stepped = new Map<HTMLImageElement, Stepped>();
  private readonly findings: PageFinding[] = [];
  private readonly reported = new WeakSet<HTMLImageElement>();
  private ids = 0;

  /** `fps` is read on each seek: a hot update in the viewer may change it. */
  constructor(
    private readonly container: HTMLElement,
    private readonly fps: () => number,
  ) {
    reelSheets.add(this.sheet);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.sheet];
  }

  /** Shows on each animated `<img>` the frame for video frame `frame`, decoded. */
  async show(frame: number): Promise<void> {
    const steps: Promise<HTMLImageElement | undefined>[] = [];
    for (const image of this.container.getElementsByTagName("img")) {
      // Most images are stills: a lookup per seek once each is known. A
      // candidate still loading may not be the one the browser shows.
      if (image.complete && animations.get(image.currentSrc || image.src) === null) {
        this.unstep(image);
      } else {
        steps.push(this.step(image, frame));
      }
    }
    for (const image of this.stepped.keys()) {
      if (!image.isConnected) this.unstep(image);
    }
    // Style reads after every write, so the page computes styles once.
    for (const image of await Promise.all(steps)) {
      if (image !== undefined) this.check(image);
    }
  }

  /** Findings made while seeking, once each; the next settle returns them. */
  takeFindings(): PageFinding[] {
    return this.findings.splice(0);
  }

  /** Steps `image` to `frame`; returns it when it shows a stepped frame. */
  private async step(
    image: HTMLImageElement,
    frame: number,
  ): Promise<HTMLImageElement | undefined> {
    // A hidden clip's image waits until a frame shows it.
    if (!image.checkVisibility()) return undefined;
    // The browser picks among a <picture>'s candidates while it loads; decode() waits for a lazy one forever.
    if (!image.complete) {
      if (image.loading === "lazy") image.loading = "eager";
      await image.decode().catch(() => {});
    }
    const url = image.currentSrc || image.src;
    const animation = await animationOf(url);
    if (animation === null) {
      this.unstep(image);
      return undefined;
    }
    const hold = image.hasAttribute("data-hold");
    const clip = image.closest<HTMLElement>("[data-reel-clip]");
    const local = frame - Number(clip?.dataset["reelStart"] ?? 0);
    const fps = this.fps();
    const index = loopFrameAt(animation.pts, animation.end, local / fps, hold);
    // Marks the last frame kept, so `data-hold` silences dead_stretch only then (src/runtime/probe.ts).
    image.toggleAttribute("data-reel-held", hold && local / fps + 1e-6 >= animation.end);
    const stepped = this.stepped.get(image) ?? this.track(image);
    // Each file's frames are their own images: another file's frame 0 is another picture.
    const loading = await animation.frame(index);
    // A candidate selected for its density (srcset="… 2x") keeps its size.
    const ratio = animation.width / image.naturalWidth;
    const density = Number.isFinite(ratio) && Math.abs(ratio - 1) >= 1e-3 ? ratio : 1;
    if (stepped.shown !== loading || stepped.density !== density) {
      stepped.shown = loading;
      stepped.density = density;
      const value =
        density === 1 ? `url("${loading.url}")` : `image-set(url("${loading.url}") ${density}x)`;
      stepped.rule.style.setProperty("content", value, "important");
    }
    // The next frame decodes while this one is captured.
    const next = loopFrameAt(animation.pts, animation.end, (local + 1) / fps, hold);
    if (next !== index) animation.frame(next).catch(() => {});
    return image;
  }

  /**
   * An author's `content: … !important` in a cascade layer beats the swap's
   * unlayered one and brings back the browser's clock, from any frame a
   * class or an ancestor makes it apply. Checked on every frame the image
   * shows; reported once per element.
   */
  private check(image: HTMLImageElement): void {
    const shown = this.stepped.get(image)?.shown;
    if (shown === undefined || this.reported.has(image)) return;
    if (getComputedStyle(image).content.includes(shown.url)) return;
    this.reported.add(image);
    this.findings.push({
      code: "runtime_error",
      severity: "error",
      ...elementOrigin(image),
      message: `<img src="${image.getAttribute("src") ?? ""}">: its styles set content, which hides the frames reel steps the animated image through, so it plays on the browser's clock`,
      fix: "remove content: … !important from the rules that match the <img>, including those inside @layer",
    });
  }

  private track(image: HTMLImageElement): Stepped {
    const id = String(++this.ids);
    image.setAttribute("data-reel-image", id);
    const index = this.sheet.insertRule(
      `img[data-reel-image="${id}"] {}`,
      this.sheet.cssRules.length,
    );
    const rule = this.sheet.cssRules[index] as CSSStyleRule;
    const stepped: Stepped = { rule };
    this.stepped.set(image, stepped);
    return stepped;
  }

  /** Back to the element's own image: it no longer animates, or left the tree. */
  private unstep(image: HTMLImageElement): void {
    const stepped = this.stepped.get(image);
    if (stepped === undefined) return;
    this.stepped.delete(image);
    image.removeAttribute("data-reel-image");
    image.removeAttribute("data-reel-held");
    this.sheet.deleteRule([...this.sheet.cssRules].indexOf(stepped.rule));
  }
}
