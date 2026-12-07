A voiceover-timed sequence, as `templates/skill/voiceover.md` teaches it: each scene lasts its line plus a lead and a tail, and a line of text appears on a spoken word through `cue()`.

- `public/voice/01.mp3`, `02.mp3`: `test/fixtures/voice/voice.mp3` and `jfk.mp3`.
- `src/voice/01.json`, `02.json`: `reel audio public/voice/<n>.mp3 --json` in this project with whisper.cpp 1.9.5 and `ggml-tiny.en.bin`, unedited.
