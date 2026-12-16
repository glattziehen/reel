Read this when timing visuals or captions to speech.

# Speech timing

`audio <files…> --fps <n> --write <dir> --require-words` writes one JSON file per input stem. Use the project's FPS and distinct filenames. This works before the video compiles. Import the JSON and regenerate after audio or FPS changes.

Word timing requires the optional transcriber and model listed by `doctor`. If a file lacks words, `--require-words` stops the batch before replacing transcripts. For duration alone, omit that flag and use `line.frames`.

- `cue(line, phrase, nth)` returns the start frame of a match, counting occurrences from 1. Matching ignores case and punctuation. A missing phrase prevents mounting. Verify the transcript before referencing it.
- Word times are relative to the audio file. Put captions in the audio clip or offset by its start when working in the parent scene.
- `caption(line, frame, chars)` returns `null` or `{ words, active, start, end }`. The active index holds through pauses. The character target defaults to 32. Shorter groups can reduce reading time.
- The last caption may outlast the audio. Size the clip to the later of `line.frames` and `caption(line, line.words.at(-1)!.f0, chars)!.end`. Use the same character target throughout.
