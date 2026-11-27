Output of whisper.cpp 1.9.5 (nixpkgs `whisper-cpp`) with model `ggml-tiny.en.bin`, recorded unedited:

    whisper-cli -m ggml-tiny.en.bin -f <input> -ojf -ml 1 -sow -np -of <name>

- `jfk.json`: `samples/jfk.wav` from the whisper.cpp repository.
- `music.json`: 10 s of a synthetic drum pattern; the model annotates it as `(upbeat music)`.
- `silence.json`: 5 s of silence; the model annotates it as `[BLANK_AUDIO]`.
