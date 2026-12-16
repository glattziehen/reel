Read this only when generating new narration. For a supplied recording go straight to [voiceover.md](voiceover.md).

# Generate speech

## 1. Choose the route

```sh
for v in GEMINI_API_KEY GOOGLE_API_KEY OPENAI_API_KEY; do printenv "$v" >/dev/null && echo "$v is set"; done
```

- Use the local route by default. If the user wants a hosted voice, check availability and ask before any paid request or sending their script to a provider.

An API key stays in its environment variable: do not print it, write it to a file or put it in a URL.

## 2. Write the script

One audio file per sentence or caption line, numbered in order: `public/voice/01.wav`, `02.wav`. Separate files give exact timings for captions without a transcriber, keep each request well under the limits below, and let you redo one line. Write numbers, symbols and abbreviations as they are spoken (`twenty twenty-six`, `three and a half million`).

## 3a. Local: Kokoro through sherpa-onnx

Kokoro-82M (Apache-2.0 weights) run by sherpa-onnx's prebuilt binary: no Python; download 380 MB once per machine. Use sherpa-onnx v1.13.8 exactly: v2 dropped the espeak-ng fallback and silently skips every word missing from its lexicon (plurals, names, digits).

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
- Try Kore for a firm voice or Puck for an upbeat one.
- Terms: Google claims no ownership of the audio. Its Prohibited Use Policy forbids presenting generated content as made solely by a human in order to deceive. On the free tier Google may use what you send to improve its products: do not send a confidential script there.

## 3c. OpenAI API

Model `gpt-4o-mini-tts`. Check availability before offering this route.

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
- Terms: the customer owns the output. OpenAI's usage policies require telling viewers that the voice is AI-generated.

## 4. Save

Each route's output is raw, at its own level (Kokoro's is about −25 LUFS, too quiet beside music). Save it as it is; `data-loudness` levels it in the mix:

```sh
mkdir -p public/voice
cp /tmp/voice-raw.wav public/voice/01.wav
```

Then [time the scenes](voiceover.md).

## Credit

Append one row per file to `public/CREDITS.md`; if the file does not exist, create it with the header `| File | Title | Creator | Licence | Source |` and `|---|---|---|---|---|`. Name the provider, model and voice:

```
| public/voice/01.wav | Voiceover line 1 (generated) | Kokoro-82M v1.0, voice af_heart, sherpa-onnx v1.13.8 (local) | Apache-2.0 model | https://huggingface.co/hexgrad/Kokoro-82M |
| public/voice/01.wav | Voiceover line 1 (generated) | Google Gemini API, gemini-3.8-flash-tts, voice Kore | AI-generated, Gemini API terms | https://ai.google.dev/gemini-api/terms |
| public/voice/01.wav | Voiceover line 1 (generated) | OpenAI API, gpt-4o-mini-tts, voice marin | AI-generated, disclosure required | https://openai.com/policies/usage-policies/ |
```

When you report the video done with an OpenAI voice, tell the user that viewers must be told the voice is AI-generated.

## When a route fails

If a download, install or request fails (an HTTP error, an `error` object in the response, an empty file), show the user the error message without the key, and offer the other available routes. Use no voice source this topic does not name; without one, deliver the video without narration and say so.
