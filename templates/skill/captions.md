Read this before captioning speech word by word: a voiceover or a recording, timed by its words.

# Captions

`caption(line, frame)` groups a line's words into captions and returns the one showing at `frame`, with the word being spoken. Style it with plain JSX.

## 1. Get the words into a file

Transcribe each audio file into a JSON file beside your code; import it, do not paste its words. Transcribe before you write the code that imports the file, and write to a temporary file first: `reel audio` mounts the video to read its fps, and a video that imports a missing or half-written file does not mount. Move the file into place only when it holds words, so a failed transcription keeps the last good one:

```sh
mkdir -p src/voice
tmp=$(mktemp src/voice/.01.XXXXXX)
if npm run -s reel -- audio public/voice/01.wav --json > "$tmp" &&
  node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).words?.length ? 0 : 1)' "$tmp"
then mv "$tmp" src/voice/01.json
else rm "$tmp"; echo "no words"
fi
```

It needs whisper.cpp and a model, which [voiceover.md](voiceover.md#word-timings) installs. Without them, or when the file holds no speech, it prints `no words`: caption per line instead (see [voiceover.md](voiceover.md#6-time-scenes-by-their-lines)). Check the transcript in the text output of `npm run -s reel -- audio public/voice/01.wav`, not by reading the JSON. To fix a misheard word, edit its `text` in the JSON.

The words' frames count from the start of the audio file, at the video's fps when you transcribed: put the captions in the clip that plays the file, and transcribe again after changing `<Reel fps>`.

## 2. Show them

```tsx
// src/captions.tsx
import { caption, useFrame } from "reel";

/** Characters a caption may hold; the clip's length in src/video.tsx uses it too. */
export const CHARS = 32;

export function Captions({ line }: { line: Parameters<typeof caption>[0] }) {
  const frame = useFrame();
  const shown = caption(line, frame, CHARS);
  if (shown === null) return null;
  return (
    <p
      style={{
        position: "absolute",
        left: "12%",
        right: "12%",
        bottom: "18%",
        margin: 0,
        padding: "16px 24px",
        borderRadius: 16,
        background: "rgba(0, 0, 0, 0.75)",
        color: "white",
        fontSize: 76,
        fontWeight: 800,
        lineHeight: 1.2,
        textAlign: "center",
        overflowWrap: "anywhere",
      }}
    >
      {shown.words.map((word, i) => (
        <span key={i} style={{ color: i === shown.active ? "#facc15" : "white" }}>
          {i > 0 && " "}
          {word}
        </span>
      ))}
    </p>
  );
}
```

```tsx
// src/video.tsx
import { Clip, Reel, caption, useFrame } from "reel";
import { CHARS, Captions } from "./captions";
import line from "./voice/01.json";

// The last caption outlasts the audio by up to its read time: show it to its end.
const frames = Math.max(line.frames, caption(line, line.words.at(-1)!.f0, CHARS)!.end);

function Backdrop() {
  const frame = useFrame();
  return <div style={{ height: "100%", background: `linear-gradient(${160 + frame * 0.3}deg, #1e1b4b, #0f172a)` }} />;
}

export default function Video() {
  return (
    <Reel width={1080} height={1920} fps={30}>
      <Clip frames={15 + frames}>
        <Backdrop />
      </Clip>
      <Clip start={15} frames={frames}>
        <audio src="/voice/01.wav" />
        <Captions line={line} />
      </Clip>
    </Reel>
  );
}
```

`shown` holds `words` (strings), `active` (the index of the word being spoken, or of the last one while the voice pauses), and `start` and `end`, the frames the caption shows from and until, for an entrance of your own (`appear(frame - shown.start)`).

## How words are grouped

A caption starts on its first word and holds for the read time `line_too_brief` counts for its words, so a caption from `caption()` is brief only when `chars` or its clip cuts it short. Once it can be read, it ends at a clause's end (`.`, `,`, `?`) or a pause, else when the next word would pass `CHARS` characters. It shows until the next caption starts, or half a second past its last word before a silence, and at least its read time: the last caption outlasts the audio, so end the clip with it, as `frames` above does.

- `CHARS = 20` makes captions of at most 20 characters: fewer words at once, for large type on a narrow frame. Fast speech can then make a caption too brief to read (`line_too_brief`); raise the number if that was not meant. Pass the same `chars` to every `caption()` call of a line, the clip's length included, or the last caption's end is computed for other captions.
- Keep the caption box clear of the frame's edges and let it wrap, long words included (`overflowWrap: "anywhere"`; no `whiteSpace: "nowrap"`), or a long word overflows it (`text_overflow`).
- Put a dark panel or a solid background behind the text, as above: over footage, plain white text is unreadable wherever the picture is light, and `reel check` does not measure contrast.
