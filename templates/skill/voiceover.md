Read this before adding narration: the three ways to synthesise it, how to level it, and how to place lines and captions.

# Voiceover

Three routes: Kokoro, a local model (free, offline, no account); Google's Gemini API; OpenAI's API. Use no other. A recording the user provides needs only steps 4 to 7.

## 1. Choose the route

```sh
for v in GEMINI_API_KEY GOOGLE_API_KEY OPENAI_API_KEY; do printenv "$v" >/dev/null && echo "$v is set"; done
```

- No key set: use the local route without asking.
- A key set: tell the user which routes are available (local: free; Gemini, OpenAI: paid per use, other voices) and let them choose. Offer to synthesise one sample sentence on each.

An API key stays in its environment variable: do not print it, write it to a file or put it in a URL.

## 2. Write the script

One audio file per sentence or caption line, numbered in order: `public/voice/01.wav`, `02.wav`. Separate files give exact timings for captions without a transcriber, keep each request well under the limits below, and let you redo one line. Write numbers, symbols and abbreviations as they are spoken (`twenty twenty-six`, `three and a half million`).

## 3a. Local: Kokoro through sherpa-onnx

Kokoro-82M (Apache-2.0 weights) run by sherpa-onnx's prebuilt binary: no Python; a 380 MB download, once per machine, takes about a minute. Use sherpa-onnx v1.13.8 exactly: v2 dropped the espeak-ng fallback and silently skips every word missing from its lexicon (plurals, names, digits).

Install once per machine; it skips what already exists:

```sh
dir="${XDG_CACHE_HOME:-$HOME/.cache}/sherpa-onnx-kokoro"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) build=linux-x64-shared ;;
  Linux-aarch64) build=linux-aarch64-shared-cpu ;;
  Darwin-arm64) build=osx-arm64-shared ;;
  Darwin-x86_64) build=osx-x64-shared ;;
esac
tts="$dir/sherpa-onnx-v1.13.8-$build/bin/sherpa-onnx-offline-tts"
model="$dir/kokoro-multi-lang-v1_0"
mkdir -p "$dir"
[ -x "$tts" ] || curl -fsSL "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-$build.tar.bz2" | tar xj -C "$dir"
[ -f "$model/model.onnx" ] || curl -fsSL "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2" | tar xj -C "$dir"
```

Synthesise one line (`--sid` picks the voice; about 0.5 s of compute per second of speech on 4 threads):

```sh
"$tts" --num-threads=4 --sid=3 \
  --kokoro-model="$model/model.onnx" --kokoro-voices="$model/voices.bin" \
  --kokoro-tokens="$model/tokens.txt" --kokoro-data-dir="$model/espeak-ng-data" \
  --kokoro-lexicon="$model/lexicon-us-en.txt" \
  --output-filename=/tmp/voice-raw.wav "Every year, costs rise a little more." > /tmp/tts.log 2>&1 \
  && test -s /tmp/voice-raw.wav && ! grep -iE "oov|error" /tmp/tts.log
```

It succeeds silently. If it fails, read `/tmp/tts.log`: an `oov` line names a word the model dropped; respell the word and run again.

Voices, best graded first (`--sid`, from the Kokoro-82M model card): American female `af_heart` 3, `af_bella` 2, `af_nicole` 6; American male `am_fenrir` 14, `am_michael` 16, `am_puck` 18; British female `bf_emma` 21; British male `bm_george` 26, `bm_fable` 25. For a British voice use `lexicon-gb-en.txt`. `--kokoro-length-scale=1.1` speaks 10% slower. Without a stated preference use `af_heart`, or render one sentence in two or three voices and let the user choose.

Licences: Kokoro-82M and sherpa-onnx are Apache-2.0, and the audio is the user's to use. sherpa-onnx v1.x includes espeak-ng (GPL-3.0), which constrains redistributing the tool, not using its audio.

## 3b. Gemini API

Model `gemini-3.8-flash-tts`. Build the body with `jq` so the script text is escaped:

```sh
jq -n --arg text "Every year, costs rise a little more." --arg style "calm, warm, clear" --arg voice "Kore" '{
  model: "gemini-3.8-flash-tts",
  input: [{type: "user_input", content: [{type: "text", text: $text,
    annotations: [{type: "speech_metadata", style: $style}]}]}],
  response_format: {type: "audio"},
  generation_config: {speech_config: [{voice: $voice}]}
}' > /tmp/tts-body.json
curl -fsS -X POST "https://generativelanguage.googleapis.com/v1beta/interactions" \
  -H "x-goog-api-key: ${GEMINI_API_KEY:-$GOOGLE_API_KEY}" -H "Content-Type: application/json" \
  -d @/tmp/tts-body.json -o /tmp/tts-response.json
jq -r '[.steps[] | select(.type=="model_output") | .content[] | select(.type=="audio")] | last | .data' \
  /tmp/tts-response.json | base64 --decode > /tmp/voice-raw.wav
```

- It returns a WAV file: 24 kHz, mono, 16-bit.
- `text` is spoken verbatim: put delivery in `style` (`speaking slowly`, `cheerful and friendly`), not in the text, or it is read aloud. Inline tags such as `<short pause>` or `<breath>` go in the text.
- Voices: Kore firm, Charon informative, Puck upbeat, Zephyr bright, Aoede breezy, Sulafat warm, Iapetus clear, Schedar even, Achird friendly, Gacrux mature; 30 in all at ai.google.dev/gemini-api/docs/speech-generation.
- Limits: 8,192 input tokens per request. Price: a free tier; paid, about $0.0023 per 10 s of audio until 2026-12-31, double from 2027-01-01.
- Terms: Google claims no ownership of the audio. Its Prohibited Use Policy forbids presenting generated content as made solely by a human in order to deceive. On the free tier Google may use what you send to improve its products: do not send a confidential script there.

## 3c. OpenAI API

Model `gpt-4o-mini-tts`. OpenAI shuts it down on 2027-01-06 with every model of this endpoint; from that date this route is unavailable, so say so and offer the others.

```sh
jq -n --arg input "Every year, costs rise a little more." --arg voice "marin" \
  --arg instructions "Calm, warm and clear." \
  '{model: "gpt-4o-mini-tts", input: $input, voice: $voice, instructions: $instructions, response_format: "wav"}' \
  > /tmp/tts-body.json
curl -fsS https://api.openai.com/v1/audio/speech \
  -H "Authorization: Bearer $OPENAI_API_KEY" -H "Content-Type: application/json" \
  -d @/tmp/tts-body.json -o /tmp/voice-raw.wav
```

- `instructions` steers accent, emotion, intonation, pace and tone. Voices: `marin` and `cedar` (OpenAI's recommendation), `alloy`, `ash`, `ballad`, `coral`, `echo`, `fable`, `nova`, `onyx`, `sage`, `shimmer`, `verse`; tuned for English.
- Limits: 4,096 characters of `input`. Price: $0.60 per million input tokens, $12 per million audio tokens.
- Terms: the customer owns the output. OpenAI's usage policies require telling viewers that the voice is AI-generated.

## 4. Level and save

Each route's output is raw, and Kokoro's is about −25 LUFS, too quiet beside music. Bring each line to −16 LUFS with peaks under −1.5 dBFS, as the final file:

```sh
mkdir -p public/voice
ffmpeg -hide_banner -loglevel error -y -i /tmp/voice-raw.wav -af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 public/voice/01.wav
npx reel audio public/voice/01.wav
```

`reel audio` prints the line's length in frames and its loudness; a line of a second or two may land up to 2 LU under −16, which is fine.

## 5. Let narration set the length

Synthesise and level every line before you write the scenes, then read each line's `frames` from `npx reel audio public/voice/01.wav --json`. Make each scene as long as the lines it carries plus the pauses between them; do not fit narration into lengths you chose first. Footage that must last as long as a line is timed in [media.md](media.md#timing-footage).

## 6. Place lines and captions

Put each line in a clip as long as the line (its `frames` from `reel audio`), with its caption in the same clip: the caption then shows exactly while the line plays. Leave about 10 frames (0.3 s at 30 fps) between lines. Place the narration beside the scenes, not inside a scene's clip, unless the scene's clip holds the whole line: a sound stops where its clip stops showing. Duck music under the lines with `data-volume` points ([media.md](media.md#music-fades-ducking-and-loops)).

```tsx
<Reel width={1920} height={1080} fps={30}>
  <Sequence>{/* the scenes */}</Sequence>
  <Clip start={15} frames={72}>
    <audio src="/voice/01.wav" />
    <Caption text="Every year, costs rise a little more." />
  </Clip>
  <Clip start={97} frames={64}>
    <audio src="/voice/02.wav" />
    <Caption text="Here is how to stop that." />
  </Clip>
</Reel>
```

`Caption` is your own component. A caption is subject to the read-time check (`line_too_brief`): a short line spoken quickly can be too brief, so let its caption clip run longer than the audio, or split the line. For word-by-word captions timed by the words, read [captions.md](captions.md).

## 7. Hear the mix

With music or effects under the voice, run `npx reel audio` without a file. It reports, without rendering, each track's frames and loudness (a track that sounds like speech is marked `(voice)`), each scene's loudness with the voice's lead over everything else, where the limiter cuts and where the mix falls silent:

```
mix: 450 frames at 30 fps, -15.8 LUFS, peak -2.1 dBFS before the limiter at f212
tracks:
  f0–f449 public/music.mp3: -27.4 LUFS, peak -14.0 dBFS · src/video.tsx:12
  f15–f86 public/voice/01.wav (voice): -16.3 LUFS, peak -3.2 dBFS · src/video.tsx:15
segments:
  f0–f149 intro: -17.1 LUFS, voice +11.2 dB over the rest
```

Keep the voice at least 10 dB over the rest in every scene. Under 6 dB, `reel check` reports `voice_buried` with the `data-volume` of each other track playing there that brings the voice's median lead over them to 10 dB. A line under 1.5 s is too short to tell from an effect and is not judged.

## 8. Credit

Append one row per file to `public/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`. Name the provider, model and voice:

```
| public/voice/01.wav | Voiceover line 1 (generated) | Kokoro-82M v1.0, voice af_heart, sherpa-onnx v1.13.8 (local) | Apache-2.0 model | https://huggingface.co/hexgrad/Kokoro-82M |
| public/voice/01.wav | Voiceover line 1 (generated) | Google Gemini API, gemini-3.8-flash-tts, voice Kore | AI-generated, Gemini API terms | https://ai.google.dev/gemini-api/terms |
| public/voice/01.wav | Voiceover line 1 (generated) | OpenAI API, gpt-4o-mini-tts, voice marin | AI-generated, disclosure required | https://openai.com/policies/usage-policies/ |
```

When you report the video done with an OpenAI voice, tell the user that viewers must be told the voice is AI-generated.

## When a route fails

If a download, install or request fails (an HTTP error, an `error` object in the response, an empty file), show the user the error message without the key, and offer the other available routes. Use no voice source this topic does not name; without one, deliver the video without narration and say so.
