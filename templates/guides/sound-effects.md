---
description: a sound effect (whoosh, click, pop, typing, riser, impact): search Openverse, measure, place, credit
---
# Sound effects

Get each effect from Openverse's audio search, anonymously, licensed CC0 or CC BY. Openverse is the only source: when it fails, go without (see the last section). Never generate an effect, and never use a file whose licence is anything else (NonCommercial, ShareAlike, NoDerivatives, sampling+).

## 1. Search, one request per cue

Name the sound, not the mood, in one to three words: `whoosh`, `ui click`, `pop`, `keyboard typing`, `notification`, `riser`, `impact`, `paper flip`, `camera shutter`. A vague query (`dramatic sound`) returns a poor match.

```sh
q=$(jq -rn --arg q "camera shutter" '$q|@uri')
curl -fsS -A "reel-asset-guide/1.0" -o /tmp/sfx.json \
  "https://api.openverse.org/v1/audio/?format=json&q=$q&license=cc0,by&length=shortest&page_size=20"
jq -r '.results[] | select(.license == "cc0" or .license == "by")
  | [.id, .license, (.duration/1000), .title, .creator] | @tsv' /tmp/sfx.json
```

- `format=json` is required: without it the API can answer with an HTML page.
- `length=shortest` keeps clips under 30 s and drops music. `page_size` above 20 is refused anonymously.
- Send the generic User-Agent above. Never put the user's name, email or project in a request.
- Anonymous limits: 100 requests a minute, 1000 a day (the `x-ratelimit-*` response headers). One search per distinct cue; reuse its file for every occurrence.

A result's fields: `id`, `title`, `creator`, `license` (`cc0` or `by`), `license_version`, `duration` (milliseconds), `filetype`, `url` (the file), `foreign_landing_url` (its page), `attribution`. The `select` above re-checks the licence of every result: Openverse does not verify licences, so never trust the filter alone.

## 2. Shortlist by duration, fetch two or three

Keep results whose duration fits the cue: up to 3 s for a one-shot (click, pop, shutter, notification, impact, whoosh); up to 12 s for a riser; up to 30 s for a texture you trim (typing, paper). Prefer CC0 when two candidates are close. Fetch the top two or three into `assets/sfx/`, named for the cue:

```sh
mkdir -p assets/sfx
url=$(jq -r --arg id "<id>" '.results[] | select(.id == $id) | .url' /tmp/sfx.json)
curl -fsS -A "reel-asset-guide/1.0" -o "assets/sfx/shutter-1.${url##*.}" "$url"
```

## 3. Measure

`reel audio` gives beats, not where a one-shot hits. Measure each candidate with FFmpeg:

```sh
measure() {
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$1")
  peak=$(ffmpeg -hide_banner -nostats -i "$1" -af "aformat=channel_layouts=mono,asetnsamples=n=480,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-" -f null - 2>/dev/null \
    | awk -F'[: =]+' '/pts_time/{t=$NF} /Peak_level/{if(m==""||$NF+0>m){m=$NF+0;pt=t}} END{printf "%.3f s at %.1f dBFS", pt, m}')
  lufs=$(ffmpeg -hide_banner -nostats -stream_loop 3 -i "$1" -af ebur128 -f null - 2>&1 | awk '/Integrated loudness/{f=1} f&&/I:/{print $2; exit}')
  echo "$1  duration ${dur}s  peak ${peak}  loudness ${lufs} LUFS"
}
for f in assets/sfx/shutter-*; do measure "$f"; done
```

The peak time is where the effect hits; before it is lead-in, after it decay. Loudness is measured over four plays of the clip, so a clip shorter than the meter's 0.4 s window still gets a value.

Reject a candidate that is not one clean event: a peak buried late in a long clip, or a title or tags naming a place or ambience (a field recording). A quiet but clean clip is usable: raise it with `data-volume`, which may exceed 1.

## 4. Choose

- The user asked for this effect, and two or more candidates pass: show them as a table (file, duration, peak time, licence, creator, page URL) and let the user pick.
- You added the effect yourself, or only one passes: pick the best fit, CC0 first.

Delete the candidates you did not use.

## 5. Place

```html
<audio src="/assets/sfx/shutter-1.mp3" data-start="2.35" data-volume="0.5"></audio>
```

- Put the peak, not the file's start, on the visual event: `data-start` = event time − peak time. Sound arriving a frame late reads as natural; early reads as wrong.
- An effect on a cut goes in the parent module that holds the sequence, at the cut's time in that parent minus the peak time, so it is not cut off where the outgoing module stops showing.
- Under a voice: an effect that overlaps any part of a spoken line should sit at least 10 dB below it. With the voice normalised to −16 LUFS (`reel guide voiceover`), set `data-volume` to 10^((−26 − L) / 20), where L is the effect's loudness, capped at 1.

## 6. Credit

Append one row per file to `assets/CREDITS.md`. If the file does not exist, create it with this header:

```
| File | Title | Creator | Licence | Source |
|---|---|---|---|---|
```

Build the row from the result:

```sh
jq -r --arg id "<id>" --arg file "assets/sfx/shutter-1.mp3" '.results[] | select(.id == $id)
  | "| \($file) | \(.title|gsub("\\|";"/")) | \(.creator|gsub("\\|";"/")) | \(if .license == "cc0" then "CC0" else "CC BY" end) \(.license_version) | \(.foreign_landing_url) |"' \
  /tmp/sfx.json >> assets/CREDITS.md
```

When you report the video done, tell the user that every `CC BY` row in `assets/CREDITS.md` must be credited where the video is published (title, creator, licence, link).

## When Openverse fails

A request that fails, times out, returns HTTP 429 (rate limit) or 5xx, or a cue with no usable result: tell the user which cue has no effect and why, and carry on without it. Do not search another site, and do not synthesise a substitute.
