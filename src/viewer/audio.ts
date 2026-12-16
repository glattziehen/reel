// Sound in the viewer, placed as the render's mix places it: the same
// `audioTracks` over the page's clips and media. The page's own <audio>
// never plays and its <video> plays at volume 0. Each track is decoded here
// and scheduled on one AudioContext, whose clock is the transport's while
// playing: the picture follows the sound, so a slow frame drops pictures
// and never delays, stretches or cuts a track.
import { audioTracks, gainAt, sourceAt, type AudioTrack } from "../media/clips.ts";
import type { ReelPage } from "../runtime/index.ts";

// Scheduled this far ahead, so every track starts on its sample, not late.
const LEAD = 0.05;

export class Soundtrack {
  private readonly context = new AudioContext({ latencyHint: "interactive" });
  /** Decoded files by `src`; `undefined` for one that does not load. */
  private readonly loading = new Map<string, Promise<AudioBuffer | undefined>>();
  private readonly decoded = new Map<string, AudioBuffer>();
  private tracks: AudioTrack[] = [];
  private sources: AudioBufferSourceNode[] = [];
  /** While playing: transport second `at` sounds at context second `when`. */
  private anchor: { at: number; when: number } | undefined;

  /** `failed` hears of a track whose file does not load. */
  constructor(private readonly failed: (track: AudioTrack) => void) {}

  /** Places the tracks of the page as it is now; files decoded before are kept. */
  set(page: ReelPage): void {
    this.tracks = audioTracks(page, { first: 0, end: page.frames });
    for (const { src } of this.tracks) this.load(src);
    // The transport runs on: restarting at the heard time would set it back by the output's delay.
    if (this.anchor === undefined) return;
    this.silence();
    const begin = Math.max(this.anchor.when, this.context.currentTime + LEAD);
    for (const track of this.tracks) this.schedule(track, begin);
  }

  /** Plays the mix from transport second `t`, replacing what played. */
  start(t: number): void {
    this.stop();
    // Allowed once the user has interacted with the page; until then `time` is undefined.
    void this.context.resume();
    this.anchor = { at: t, when: this.context.currentTime + LEAD };
    for (const track of this.tracks) this.schedule(track, this.anchor.when);
  }

  stop(): void {
    this.anchor = undefined;
    this.silence();
  }

  private silence(buffer?: AudioBuffer): void {
    this.sources = this.sources.filter((source) => {
      if (buffer !== undefined && source.buffer !== buffer) return true;
      source.stop();
      source.disconnect();
      return false;
    });
  }

  /**
   * The transport second the speakers play now; `undefined` unless playing
   * on a running context. Holds at the start until the first sample is heard.
   */
  time(): number | undefined {
    const { anchor, context } = this;
    if (anchor === undefined || context.state !== "running") return undefined;
    const { contextTime = 0, performanceTime = 0 } = context.getOutputTimestamp();
    // The last output timestamp carried forward; before the first, the clock less the output's delay.
    const heard =
      performanceTime > 0
        ? contextTime + (performance.now() - performanceTime) / 1000
        : context.currentTime - (context.outputLatency || context.baseLatency);
    return anchor.at + Math.max(0, heard - anchor.when);
  }

  /** Replace only the changed sound. Other tracks keep playing on the same clock. */
  reload(file: string): void {
    const changed = [...this.loading.keys()].filter(
      (src) => file === src || file === `public/${src}`,
    );
    for (const src of changed) {
      const buffer = this.decoded.get(src);
      if (buffer !== undefined) this.silence(buffer);
      this.loading.delete(src);
      this.decoded.delete(src);
      if (this.tracks.some((track) => track.src === src)) this.load(src);
    }
  }

  private load(src: string): void {
    if (this.loading.has(src)) return;
    // `src` is the URL path the page loads, without its leading `/`.
    const loading = fetch(`/${src}`)
      .then((response) => {
        if (!response.ok) throw new Error(`${response.status}`);
        return response.arrayBuffer();
      })
      .then((bytes) => this.context.decodeAudioData(bytes))
      .catch(() => undefined);
    this.loading.set(src, loading);
    void loading.then((buffer) => {
      // Forgotten meanwhile: the file changed, and a fresh load is under way.
      if (this.loading.get(src) !== loading) return;
      const tracks = this.tracks.filter((track) => track.src === src);
      if (buffer === undefined) {
        for (const track of tracks) this.failed(track);
        return;
      }
      this.decoded.set(src, buffer);
      // A file decoded while playing joins at the transport's position.
      if (this.anchor === undefined) return;
      const begin = Math.max(this.anchor.when, this.context.currentTime + LEAD);
      for (const track of tracks) this.schedule(track, begin);
    });
  }

  /** Schedules what is left of `track` after the anchor, or after now if later. */
  private schedule(track: AudioTrack, begin: number): void {
    const { anchor, context } = this;
    const buffer = this.decoded.get(track.src);
    if (anchor === undefined || buffer === undefined) return;
    const local = anchor.at + (begin - anchor.when) - track.start;
    const when = begin + Math.max(0, -local);
    const from = Math.max(0, local);
    if (from >= track.duration) return;
    const offset = sourceAt(track, from, buffer.duration);
    if (offset === undefined || offset >= buffer.duration) return;
    // The rate changes the pitch, which the render keeps: the preview trades that for sync.
    const source = new AudioBufferSourceNode(context, { buffer, playbackRate: track.speed });
    if (track.loop !== undefined) {
      source.loop = true;
      source.loopStart = track.loop.start;
      source.loopEnd = track.loop.end ?? buffer.duration;
    }
    // The volume is linear between its points, as the gain's ramps are; a
    // point past the end still sets the slope before it.
    const gain = new GainNode(context);
    gain.gain.setValueAtTime(gainAt(track, from), when);
    for (const point of track.volume) {
      if (point.at > from) gain.gain.linearRampToValueAtTime(point.gain, when + point.at - from);
    }
    source.connect(gain).connect(context.destination);
    source.start(when, offset);
    source.stop(when + track.duration - from);
    this.sources.push(source);
  }
}
