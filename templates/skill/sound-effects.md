Read this before adding a sound effect (whoosh, click, pop, typing, riser, impact): where to find one, how to measure, place and credit it.

# Sound effects

Get each effect from Openverse's audio search, anonymously, licensed CC0 or CC BY. Openverse is the only source: when it fails, go without (see the last section). Do not generate an effect, and use no file under any other licence (NonCommercial, ShareAlike, NoDerivatives, sampling+): those limit where the user may publish the video.

## 1. Search, one request per cue

Name the sound, not the mood, in one to three words: `whoosh`, `ui click`, `pop`, `keyboard typing`, `notification`, `riser`, `impact`, `paper flip`, `camera shutter`. A vague query (`dramatic sound`) returns poor matches.

```sh
q=$(jq -rn --arg q "camera shutter" '$q|@uri')
curl -fsS -A "reel-asset-guide/1.0" -o /tmp/sfx.json \
  "https://api.openverse.org/v1/audio/?format=json&q=$q&license=cc0,by&length=shortest&page_size=20"
jq -r '.results[] | select(.license == "cc0" or .license == "by")
  | [.id, .license, (.duration/1000), .title, .creator] | @tsv' /tmp/sfx.json
```

- `format=json` is required: without it the API may answer with an HTML page.
- `length=shortest` keeps clips under 30 s and drops music. Anonymous requests may ask for at most 20 results.
- Send the generic User-Agent above, and never the user's name, email or project.
- Anonymous limits are 100 requests a minute and 1,000 a day. Search once per distinct cue and reuse its file for every occurrence.
- Openverse does not verify licences, so the `select` re-checks each result's licence; keep it.

## 2. Shortlist by duration, fetch two or three

Keep results whose duration fits the cue: up to 3 s for a one-shot (click, pop, shutter, notification, impact, whoosh), up to 12 s for a riser, up to 30 s for a texture you trim (typing, paper). Prefer CC0 when two are close. Fetch the best two or three into `public/sfx/`, named for the cue:

```sh
mkdir -p public/sfx
url=$(jq -r --arg id "<id>" '.results[] | select(.id == $id) | .url' /tmp/sfx.json)
curl -fsS -A "reel-asset-guide/1.0" -o "public/sfx/shutter-1.${url##*.}" "$url"
```

## 3. Measure

```sh
npx reel audio public/sfx/shutter-1.mp3
```

It prints the length in frames, the peak's frame and level, and the loudness in LUFS. The peak is where the effect hits: before it is lead-in, after it decay. Reject a candidate that is not one clean event: a peak late in a long clip, or a title or tags naming a place or ambience (a field recording). A quiet but clean clip is fine: raise it with `data-volume`, which may exceed 1.

## 4. Choose

- If the user asked for this effect and two or more candidates pass, show them as a table (file, length, peak frame, licence, creator, page URL) and let the user pick.
- If you added the effect yourself, or one passes, pick the best fit, CC0 first.

Delete the candidates you did not use.

## 5. Place

Put the effect in a clip of its own beside the scenes, not inside a scene's clip, so it is not cut off where that scene ends. Start it so its peak, not its first frame, lands on the visual event: `start` = event frame − peak frame. Give the clip at least the sound's length in frames. If event frame − peak frame is negative (an event near frame 0), make a copy without the lead-in (`ffmpeg -i in.mp3 -ss 0.1 out.mp3`) and measure the copy with `reel audio`: a negative `start` is `timeline_invalid`.

```tsx
<Reel width={1920} height={1080} fps={30}>
  <Sequence>{/* the scenes */}</Sequence>
  {/* The cut is at frame 90 and the effect peaks at its frame 4. */}
  <Clip start={86} frames={20}>
    <audio src="/sfx/whoosh-1.mp3" data-volume="0.5" />
  </Clip>
</Reel>
```

Under a voice, an effect that overlaps any part of a spoken line should sit at least 10 dB below it. With the voice at −16 LUFS ([voiceover.md](voiceover.md)), set `data-volume` to 10^((−26 − L) / 20), where L is the effect's loudness, at most 1.

Then run `npx reel audio` without a file: it lists each track's loudness and frames, the voice's lead in each scene, and `limiter:` lines where effects stacked on music push the sum over full scale. `reel check` reports `voice_buried` when a voice leads the music and effects playing with it by under 6 dB over half a second of its speech, and `mix_overload` when the limiter must cut more than 3 dB; each fix names the `data-volume` to set on every track it lowers.

## 6. Credit

Append one row per file to `public/CREDITS.md`. If the file does not exist, create it with this header:

```
| File | Title | Creator | Licence | Source |
|---|---|---|---|---|
```

Build the row from the search result:

```sh
jq -r --arg id "<id>" --arg file "public/sfx/shutter-1.mp3" '.results[] | select(.id == $id)
  | "| \($file) | \(.title|gsub("\\|";"/")) | \(.creator|gsub("\\|";"/")) | \(if .license == "cc0" then "CC0" else "CC BY" end) \(.license_version) | \(.foreign_landing_url) |"' \
  /tmp/sfx.json >> public/CREDITS.md
```

When you report the video done, tell the user that every `CC BY` row in `public/CREDITS.md` must be credited where the video is published (title, creator, licence, link).

## When Openverse fails

If a request fails, times out or returns HTTP 429 or 5xx, or a cue has no usable result, tell the user which cue has no effect and why, and carry on without it. Do not search another site or synthesise a substitute.
