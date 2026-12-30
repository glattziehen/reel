# Changelog

All notable changes to this project are documented in this file.

## [0.4.2](https://github.com/glattziehen/reel/compare/v0.4.1...v0.4.2) - 2026-12-30

### Features

- Draw WebGL on the GPU when there is one ([#123](https://github.com/glattziehen/reel/pull/123))
- Draw WebGL with Metal on macOS ([#127](https://github.com/glattziehen/reel/pull/127))

### Bug fixes

- _(init)_ Install a complete TypeScript when npm's cache is old ([#125](https://github.com/glattziehen/reel/pull/125))

### Build and CI

- Run the test suite on macOS too ([#126](https://github.com/glattziehen/reel/pull/126))
- Run the macOS tests in one job ([#128](https://github.com/glattziehen/reel/pull/128))

## [0.4.1](https://github.com/glattziehen/reel/compare/v0.4.0...v0.4.1) - 2026-12-29

### Bug fixes

- Keep footage sharp through the 2× capture ([#121](https://github.com/glattziehen/reel/pull/121))

## [0.4.0](https://github.com/glattziehen/reel/compare/v0.3.0...v0.4.0) - 2026-12-21

### Features

- _(preview)_ [**breaking**] Group preview settings, centre the transport, remove Draft render ([#111](https://github.com/glattziehen/reel/pull/111))
- _(viewer)_ Move the viewer to React, Tailwind and COSS UI ([#113](https://github.com/glattziehen/reel/pull/113))
- _(preview)_ Add playback speed 0.5x to 2x, keep the sound's pitch ([#114](https://github.com/glattziehen/reel/pull/114))
- _(viewer)_ Export the video to a file from the viewer ([#116](https://github.com/glattziehen/reel/pull/116))

### Bug fixes

- _(viewer)_ Keep sound in sync at new speeds, ignore shortcuts behind Export ([#118](https://github.com/glattziehen/reel/pull/118))
- _(viewer)_ Show every frame in frame-exact playback, report failed copies ([#120](https://github.com/glattziehen/reel/pull/120))

### Performance

- Shorten the local test loop and keep full coverage in CI ([#117](https://github.com/glattziehen/reel/pull/117))

### Documentation

- Show how reviewers collaborate with agents in the README demo ([#115](https://github.com/glattziehen/reel/pull/115))

### Build and CI

- Run the PR title check on `pull_request` ([#119](https://github.com/glattziehen/reel/pull/119))

## [0.3.0](https://github.com/glattziehen/reel/compare/v0.2.1...v0.3.0) - 2026-12-21

### Features

- _(preview)_ Show the `Film` favicon, name the project in the tab title ([#107](https://github.com/glattziehen/reel/pull/107))
- _(check)_ [**breaking**] Remove `dead_stretch`, `line_too_brief`, `silent_film` ([#108](https://github.com/glattziehen/reel/pull/108))

### Testing

- Remove the races behind three flaky tests ([#110](https://github.com/glattziehen/reel/pull/110))

## [0.2.1](https://github.com/glattziehen/reel/compare/v0.2.0...v0.2.1) - 2026-12-17

### Features

- Copy all comments with yy and hide comment targets in the review UI ([#105](https://github.com/glattziehen/reel/pull/105))

## [0.2.0](https://github.com/glattziehen/reel/compare/v0.1.2...v0.2.0) - 2026-12-16

### Features

- Show a progress bar while reel render captures frames ([#95](https://github.com/glattziehen/reel/pull/95))
- [**breaking**] Simplify video review and keep comments until deleted ([#98](https://github.com/glattziehen/reel/pull/98))
- Support AV1 encoding and MKV output in reel render ([#96](https://github.com/glattziehen/reel/pull/96))
- Play preview from background drafts that re-render on save ([#102](https://github.com/glattziehen/reel/pull/102))

### Bug fixes

- Stop audio crackling during review playback ([#97](https://github.com/glattziehen/reel/pull/97))
- _(preview)_ Print failed draft renders in the terminal and restore the button ([#93](https://github.com/glattziehen/reel/pull/93))
- Name the install command when Playwright's Chromium is missing ([#92](https://github.com/glattziehen/reel/pull/92))
- Play preview sound on one audio clock the picture follows ([#99](https://github.com/glattziehen/reel/pull/99))

### Performance

- Capture draft frames on demand in Linux Chromium ([#103](https://github.com/glattziehen/reel/pull/103))
- Uncap draft capture on macOS ([#104](https://github.com/glattziehen/reel/pull/104))

### Documentation

- Serve the review UI by default after video changes ([#100](https://github.com/glattziehen/reel/pull/100))

### Build and CI

- Install Node and FFmpeg with pixi instead of apt ([#101](https://github.com/glattziehen/reel/pull/101))

### Other

- Open the release pull request as a draft ([#91](https://github.com/glattziehen/reel/pull/91))

## [0.1.2](https://github.com/glattziehen/reel/compare/v0.1.1...v0.1.2) - 2026-12-16

### Features

- _(viewer)_ Open on comments, add icons to buttons ([#87](https://github.com/glattziehen/reel/pull/87))
- Data-allow to skip findings on a deliberate design; group repeated findings in text output ([#89](https://github.com/glattziehen/reel/pull/89))
- Simplify video authoring and batch audio analysis ([#90](https://github.com/glattziehen/reel/pull/90))

## [0.1.1](https://github.com/glattziehen/reel/compare/v0.1.0...v0.1.1) - 2026-12-16

### Features

- _(viewer)_ Replace a comment's `Done` toggle with `Copy` ([#86](https://github.com/glattziehen/reel/pull/86))

### Documentation

- Add CI and npm badges to the README ([#85](https://github.com/glattziehen/reel/pull/85))

### Build and CI

- Create a GitHub release with the changelog section when tagging ([#82](https://github.com/glattziehen/reel/pull/82))

## [0.1.0](https://github.com/glattziehen/reel/releases/tag/v0.1.0) - 2026-12-15

### Features

- Render a single module ([#1](https://github.com/glattziehen/reel/pull/1))
- Add audio analysis, doctor and guide ([#2](https://github.com/glattziehen/reel/pull/2))
- Add modules and sequences ([#3](https://github.com/glattziehen/reel/pull/3))
- Add mount ids, hiding and add locking ([#5](https://github.com/glattziehen/reel/pull/5))
- Add snapshot and inspect ([#4](https://github.com/glattziehen/reel/pull/4))
- Add media and audio mix ([#6](https://github.com/glattziehen/reel/pull/6))
- Add findings, lint and determinism checks ([#7](https://github.com/glattziehen/reel/pull/7))
- Add project lifecycle ([#8](https://github.com/glattziehen/reel/pull/8))
- Add reel diff ([#9](https://github.com/glattziehen/reel/pull/9))
- Add watch and live viewer ([#10](https://github.com/glattziehen/reel/pull/10))
- Add measured checks ([#11](https://github.com/glattziehen/reel/pull/11))
- _(audio)_ Report duration, peak and loudness ([#14](https://github.com/glattziehen/reel/pull/14))
- Add React library and render ([#16](https://github.com/glattziehen/reel/pull/16))
- Add React project and init ([#17](https://github.com/glattziehen/reel/pull/17))
- Add frames and inspect for React videos ([#18](https://github.com/glattziehen/reel/pull/18))
- Add media and audio for React videos ([#19](https://github.com/glattziehen/reel/pull/19))
- Add checks for React videos ([#20](https://github.com/glattziehen/reel/pull/20))
- Add skill and evals ([#21](https://github.com/glattziehen/reel/pull/21))
- Add preview ([#23](https://github.com/glattziehen/reel/pull/23))
- Add reel diff for React videos ([#22](https://github.com/glattziehen/reel/pull/22))
- _(motion)_ Add direction defaults, entrance helper and stillness finding ([#25](https://github.com/glattziehen/reel/pull/25))
- _(footage)_ Add hold, speed and zoom timing ([#26](https://github.com/glattziehen/reel/pull/26))
- _(render)_ Add opt-in 2× capture ([#27](https://github.com/glattziehen/reel/pull/27))
- _(render)_ Add output frame rate ([#29](https://github.com/glattziehen/reel/pull/29))
- _(preview)_ Add comments on elements ([#30](https://github.com/glattziehen/reel/pull/30))
- _(render)_ Capture at 2× by default; add --scale and --capture ([#31](https://github.com/glattziehen/reel/pull/31))
- _(inspect)_ --range prints how elements move over frames ([#38](https://github.com/glattziehen/reel/pull/38))
- _(preview)_ Keep review comments in .reel/comments.md, mark them done with reel comments --done ([#33](https://github.com/glattziehen/reel/pull/33))
- Data-fit shrinks text to fit its box ([#35](https://github.com/glattziehen/reel/pull/35))
- _(captions)_ Caption() groups word timestamps into captions ([#34](https://github.com/glattziehen/reel/pull/34))
- _(audio)_ Add volume over time and looping sound ([#36](https://github.com/glattziehen/reel/pull/36))
- _(media)_ Play animated images in step with the video ([#40](https://github.com/glattziehen/reel/pull/40))
- _(cli)_ Negative frame numbers count from the end ([#32](https://github.com/glattziehen/reel/pull/32))
- _(audio)_ Report the video's mix; add voice_buried and mix_overload findings ([#39](https://github.com/glattziehen/reel/pull/39))
- Make several videos from one project with src/videos/<name>.tsx and --video ([#37](https://github.com/glattziehen/reel/pull/37))
- _(frames)_ Footage grid with cased lines and labels on chips, readable on any picture ([#46](https://github.com/glattziehen/reel/pull/46))
- Time scenes to voice lines and cue elements on spoken words with cue() ([#49](https://github.com/glattziehen/reel/pull/49))
- _(check)_ Name what drew a nondeterministic frame and why; findings give the clip's own frames ([#45](https://github.com/glattziehen/reel/pull/45))
- _(check)_ Add transition_same_footage for a transition between two clips of one video file ([#47](https://github.com/glattziehen/reel/pull/47))
- _(audio)_ Data-loudness levels each track to a target loudness in the mix ([#48](https://github.com/glattziehen/reel/pull/48))
- _(init)_ --bare scaffolds a video without example scenes ([#53](https://github.com/glattziehen/reel/pull/53))
- _(frames)_ --crop writes an enlarged region of each --at frame, in video pixels ([#54](https://github.com/glattziehen/reel/pull/54))
- _(check)_ Two finding severities, error and note; remove silencing attributes ([#64](https://github.com/glattziehen/reel/pull/64))
- _(demo)_ Turn the sunrise frames into a full-screen gouache painting ([#72](https://github.com/glattziehen/reel/pull/72))
- _(preview)_ Copy all in the Comments tab copies the open comments as a prompt ([#73](https://github.com/glattziehen/reel/pull/73))
- _(preview)_ Add a playhead knob to grab when scrubbing the timeline ([#74](https://github.com/glattziehen/reel/pull/74))
- Scaffold a reel npm script so projects run their pinned reel ([#79](https://github.com/glattziehen/reel/pull/79))

### Bug fixes

- Issues found by making real videos ([#12](https://github.com/glattziehen/reel/pull/12))
- Check and media bugs found by evals ([#24](https://github.com/glattziehen/reel/pull/24))
- _(check)_ No outside_safe_zone from camera moves, no low_contrast while text fades ([#50](https://github.com/glattziehen/reel/pull/50))
- _(check)_ Drop compositor raster noise from nondeterministic_frame; name will-change: transform ([#59](https://github.com/glattziehen/reel/pull/59))
- _(check)_ Cut layout false positives; remove clipped_by_ancestor and outside_safe_zone ([#62](https://github.com/glattziehen/reel/pull/62))
- _(check)_ Cut contrast and timing false positives; remove mostly_still and first_frame_empty ([#63](https://github.com/glattziehen/reel/pull/63))
- _(check)_ Remove low_contrast, text_occluded and the diagnostic view ([#66](https://github.com/glattziehen/reel/pull/66))
- _(lint)_ Resolve the most specific export pattern; install the demo's fonts from npm ([#77](https://github.com/glattziehen/reel/pull/77))

### Performance

- _(render)_ Capture JPEG where pixels are only re-encoded or looked at ([#42](https://github.com/glattziehen/reel/pull/42))
- Read only the footage the checked or captured frames show ([#51](https://github.com/glattziehen/reel/pull/51))
- _(render)_ X264 thread per 1080p of output and planar RGB scale step; add render benchmark ([#52](https://github.com/glattziehen/reel/pull/52))
- _(check)_ JPEG fingerprints, concurrent views, 2 samples a second ([#61](https://github.com/glattziehen/reel/pull/61))
- _(check)_ Compare each chunk's first sample; boot page as first view; even chunks ([#65](https://github.com/glattziehen/reel/pull/65))

### Refactors

- Remove duplicate helpers, dead code and stale docs ([#28](https://github.com/glattziehen/reel/pull/28))
- Rename Sequence to Montage ([#58](https://github.com/glattziehen/reel/pull/58))
- _(skill)_ Import Lucide icons from npm instead of pasting their SVG paths ([#75](https://github.com/glattziehen/reel/pull/75))

### Documentation

- Add design plan and development conventions
- Add asset guides for sound effects, voiceover, icons and fonts ([#13](https://github.com/glattziehen/reel/pull/13))
- _(skill)_ Add recipes for zoomed regions, motion along paths, looping flows and state that builds up ([#44](https://github.com/glattziehen/reel/pull/44))
- _(skill)_ Review motion with inspect --range and sound with reel audio, not draft renders ([#55](https://github.com/glattziehen/reel/pull/55))
- _(skill)_ Name reel frames --scene --at for chosen frames of one scene ([#56](https://github.com/glattziehen/reel/pull/56))
- Ship Lucide's ISC licence for the skill's rocket icon paths ([#57](https://github.com/glattziehen/reel/pull/57))
- _(readme)_ Say what reel offers and embed a demo video made with reel ([#67](https://github.com/glattziehen/reel/pull/67))
- _(readme)_ Play the demo video inline from a GitHub upload ([#68](https://github.com/glattziehen/reel/pull/68))
- _(skill)_ Install fonts from Fontsource instead of downloading font files ([#78](https://github.com/glattziehen/reel/pull/78))

### Testing

- Make tests reliable, clean and faster ([#15](https://github.com/glattziehen/reel/pull/15))

### Build and CI

- Shard the tests four ways; fit the skill's example title in the safe zone ([#41](https://github.com/glattziehen/reel/pull/41))
- Install reel from its private Git repository ([#43](https://github.com/glattziehen/reel/pull/43))
- Publish to npm through a release pull request ([#71](https://github.com/glattziehen/reel/pull/71))

### Other

- Publish reel under the MIT licence ([#60](https://github.com/glattziehen/reel/pull/60))
- _(demo)_ Keep the video out of git; tell agents to upload it to the PR ([#69](https://github.com/glattziehen/reel/pull/69))
- Remove plans/ and the pointers to it ([#70](https://github.com/glattziehen/reel/pull/70))
- Add `@moritzwilksch`, `@pavelzw` as code owners ([#76](https://github.com/glattziehen/reel/pull/76))
