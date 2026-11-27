---
description: narration: a local Kokoro model by default, or the Gemini or OpenAI API when the user has a key
---
# Voiceover

Three routes: Kokoro, a local model (free, offline, no account); Google's Gemini API; OpenAI's API. Use no other.

## 1. Choose the route

```sh
for v in GEMINI_API_KEY GOOGLE_API_KEY OPENAI_API_KEY; do printenv "$v" >/dev/null && echo "$v is set"; done
```

- No key set: use the local route without asking.
- A key set: tell the user which routes are available (local: free; Gemini, OpenAI: paid per use, different voices) and let them choose. Offer to synthesise one sample sentence on each.

An API key stays in its environment variable: never print it, write it to a file, or put it in a URL.

## 2. Write the script

One audio file per sentence or caption line, numbered in order: `assets/voice/01.wav`, `02.wav`. Separate files give you exact timings for captions without a transcriber, keep each request well under the limits below, and let you redo one line. Write numbers, symbols and abbreviations as they are spoken (`twenty twenty-six`, `three and a half million`, `G-SAP`).

## 3a. Local: Kokoro through sherpa-onnx

Kokoro-82M (Apache-2.0 weights) run by sherpa-onnx's prebuilt binary: no Python; a 380 MB download, once per machine, takes about a minute. Use sherpa-onnx v1.13.8 exactly: v2 dropped the espeak-ng fallback and silently skips every word missing from its lexicon (plurals, names, digits).

Install once per machine; skip if `$tts` already exists:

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

Synthesise one line (`--sid` picks the voice; about 0.5 s of compute per second of speech on 4 CPU threads):

```sh
"$tts" --num-threads=4 --sid=3 \
  --kokoro-model="$model/model.onnx" --kokoro-voices="$model/voices.bin" \
  --kokoro-tokens="$model/tokens.txt" --kokoro-data-dir="$model/espeak-ng-data" \
  --kokoro-lexicon="$model/lexicon-us-en.txt" \
  --output-filename=/tmp/voice-raw.wav "Every year, costs rise a little more." 2>&1 | grep -iE "oov|error"
```

The command prints nothing when it succeeds. A line means a word was dropped or the run failed: respell the word and run again.

Voices, best graded first (`--sid`, from the Kokoro-82M model card): American female `af_heart` 3, `af_bella` 2, `af_nicole` 6; American male `am_fenrir` 14, `am_michael` 16, `am_puck` 18; British female `bf_emma` 21; British male `bm_george` 26, `bm_fable` 25. For a British voice use `lexicon-gb-en.txt`. `--kokoro-length-scale=1.1` speaks 10% slower. Without a stated preference, use `af_heart`, or render one sentence in two or three voices and let the user choose.

Licences: Kokoro-82M and sherpa-onnx are Apache-2.0, and the audio is yours to use. sherpa-onnx v1.x includes espeak-ng (GPL-3.0), which constrains redistributing the tool, not using the audio it produces.

## 3b. Gemini API

Model `gemini-3.8-flash-tts` (Gemini 3.8 Flash TTS). Build the body with `jq` so the script text is escaped:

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

- Returns a WAV file: 24 kHz, mono, 16-bit.
- `text` is spoken verbatim: put delivery in `style` (`speaking slowly`, `cheerful and friendly`), never in the text, or it is read aloud. Inline tags such as `<short pause>` or `<breath>` go in the text.
- Voices (name, character): Kore firm, Charon informative, Puck upbeat, Zephyr bright, Aoede breezy, Sulafat warm, Iapetus clear, Schedar even, Achird friendly, Gacrux mature; 30 in all at ai.google.dev/gemini-api/docs/speech-generation.
- Limits: 8,192 input tokens per request. Price: free tier available; paid, about $0.0023 per 10 s of audio until 2026-12-31, double from 2027-01-01.
- No word timestamps.
- Terms: Google claims no ownership of the audio. Its Prohibited Use Policy forbids presenting generated content as made solely by a human in order to deceive. On the free tier Google may use what you send to improve its products: do not send a confidential script there.

## 3c. OpenAI API

Model `gpt-4o-mini-tts`. OpenAI shuts it down on 2027-01-06, with every model of this endpoint; from that date this route is unavailable, so say so and offer the others.

```sh
jq -n --arg input "Every year, costs rise a little more." --arg voice "marin" \
  --arg instructions "Calm, warm and clear." \
  '{model: "gpt-4o-mini-tts", input: $input, voice: $voice, instructions: $instructions, response_format: "wav"}' \
  > /tmp/tts-body.json
curl -fsS https://api.openai.com/v1/audio/speech \
  -H "Authorization: Bearer $OPENAI_API_KEY" -H "Content-Type: application/json" \
  -d @/tmp/tts-body.json -o /tmp/voice-raw.wav
```

- `instructions` steers accent, emotion, intonation, pace and tone. Voices: `marin` and `cedar` (OpenAI's recommendation), `alloy`, `ash`, `ballad`, `coral`, `echo`, `fable`, `nova`, `onyx`, `sage`, `shimmer`, `verse`; optimised for English.
- Limits: 4,096 characters of `input`. Price: $0.60 per million input tokens, $12 per million audio tokens.
- No word timestamps.
- Terms: the customer owns the output. OpenAI's usage policies require a clear disclosure to viewers that the voice is AI-generated, not human.

## 4. Normalise and save

Every route's output is raw. Bring each line to −16 LUFS with peaks under −1.5 dBFS, as the final file:

```sh
ffmpeg -hide_banner -loglevel error -y -i /tmp/voice-raw.wav -af loudnorm=I=-16:TP=-1.5:LRA=11 -ar 48000 assets/voice/01.wav
ffprobe -v error -show_entries format=duration -of csv=p=0 assets/voice/01.wav
```

The duration is the line's length; Kokoro's files start with about 0.08 s of silence. Kokoro's raw output measures about −25 LUFS, too quiet beside music; a line of a second or two can land up to 2 LU under −16 after this, which is fine.

## 5. Place and time

```html
<audio src="/assets/voice/01.wav" data-start="0.5"></audio>
<audio src="/assets/voice/02.wav" data-start="3.9"></audio>
```

Put the narration in the root module, or in the lowest module whose time span holds every line: a sound is cut where its module stops showing. Start each line after the previous one ends, plus a pause (about 0.3 s between sentences). A caption for a line shows from its `data-start` for the line's duration. For word-level timing, `reel audio assets/voice/01.wav --json` returns `words` when whisper.cpp and a model are installed (`reel doctor` says how); without them, time captions per line.

## 6. Credit

Append one row per file to `assets/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`. Name the provider, model and voice:

```
| assets/voice/01.wav | Voiceover line 1 (generated) | Kokoro-82M v1.0, voice af_heart, sherpa-onnx v1.13.8 (local) | Apache-2.0 model | https://huggingface.co/hexgrad/Kokoro-82M |
| assets/voice/01.wav | Voiceover line 1 (generated) | Google Gemini API, gemini-3.8-flash-tts, voice Kore | AI-generated, Gemini API terms | https://ai.google.dev/gemini-api/terms |
| assets/voice/01.wav | Voiceover line 1 (generated) | OpenAI API, gpt-4o-mini-tts, voice marin | AI-generated, disclosure required | https://openai.com/policies/usage-policies/ |
```

When you report the video done with an OpenAI voice, tell the user that viewers must be told the voice is AI-generated.

## When a route fails

A download, install or request that fails (HTTP error, an `error` object in the response, an empty file): show the user the error message, without the key, and offer the other available routes. Never fall back to a voice source this guide does not name; without one, deliver the video without narration and say so.
