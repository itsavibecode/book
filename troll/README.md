# Baited — troll video maker

A single-page, no-backend troll video generator. You give it a **bait** (an image or a
clip), pick a **sound or clip**, set a **duration**, and it renders an 854x480 MP4
entirely in the browser with ffmpeg.wasm. Nothing is ever uploaded.

Live at **https://bookhockeys.com/troll/**

Two ways a video can come out, decided by what you attach as the preset:

| Preset is | What you get | Duration |
|---|---|---|
| **audio** | The bait holds (a still image, or your clip with its own sound stripped) while the sound loops for the whole duration. | Yours to set; the sound loops to fill it |
| **audio + Loop the bait** | As above, but a video or GIF bait repeats silently until the duration is up instead of ending early. | Yours to set; both bait and sound loop to fill it |
| **video** | The bait shows for exactly **5 frames** (0.2083 s at 24 fps), then hard-cuts to the clip, which supplies the audio. | Fixed to the clip's own length |

Duration behaves differently in the two modes because the media does. A sound can be
looped to whatever length you ask for; a clip cannot — stretching it is not an option and
cutting it short loses the ending. So picking a clip preset measures that clip and locks
the Duration field to it (plus the 5 intro frames, rounded up). Your own duration is
remembered and comes straight back when you switch to a sound preset.

Every output is 854x480 letterboxed on black, 24 fps, H.264 `ultrafast` CRF 28,
AAC 96k, `+faststart`, downloaded under a random 8-character name.

---

## Files

```
index.html            the whole app — markup, CSS custom properties, vanilla JS
vendor/ffmpeg.js      @ffmpeg/ffmpeg 0.12.10 UMD build, vendored verbatim (MIT)
vendor/814.ffmpeg.js  its worker chunk — must be same-origin, which is why it is vendored
favicon.svg           inline-drawn hook mark
favicon-*.png         16 / 32 / 192
apple-touch-icon.png  180x180
og-card.png           1200x630 share card
watermark.png         the optional burn-in badge (also inlined as base64 in index.html)
tools/make-assets.py  regenerates every image above, and the base64 blob
```

There is no build step. Open `index.html` over HTTP and it runs. (Over `file://` it
will not — Workers and WebCrypto both need a real origin.)

## Pinned dependencies

Exactly two, both pinned, nothing else at runtime:

| Package | Version | Where it lives |
|---|---|---|
| `@ffmpeg/ffmpeg` | 0.12.10 (UMD) | vendored in `vendor/` — the worker must be same-origin |
| `@ffmpeg/core` | 0.12.10 (single-thread UMD) | R2, because the wasm is 32 MB |

```
CORE_BASE = https://pub-516bf519bcaf4ebba2d1e3006fafce78.r2.dev/ffmpeg/0.12.10
  ffmpeg-core.js     112,059 B   sha256 b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21
  ffmpeg-core.wasm 32,232,419 B  sha256 9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7
```

Both files are fetched, **checked against those hashes**, and only then wrapped in blob
URLs and handed to `ffmpeg.load()`. A mismatch refuses to run and says so in the red
banner. Objects on R2 are immutable per version, so bumping the core means uploading a
new `0.12.x/` prefix and changing `CORE_BASE` — old paths stay put so cached pages keep
working. Re-upload with `bash r2/setup.sh` in the plan folder.

The core is **single-threaded on purpose**: no `SharedArrayBuffer`, so the page needs no
COOP/COEP headers and runs on plain static hosting.

## The four recipes

`buildArgs()` in `index.html` produces one argument array per combination of
bait kind and preset kind. A self-check compares all six documented variants against
the reference arrays token for token on every page load; it is silent when they match
and shouts in the console when they do not. To see them all:

```
https://bookhockeys.com/troll/?selftest=1
```

or call `baitedSelfTest()` from the console.

## Adding presets

`PRESETS` near the top of the script is the whole registry:

```js
var PRESET_BASE = 'https://pub-516bf519bcaf4ebba2d1e3006fafce78.r2.dev/presets';
var PRESETS = [
  { id: 'moaner', name: 'Moaner (sound)', kind: 'audio', url: PRESET_BASE + '/moaner.mp3' },
  { id: 'denino', name: 'Emo Denino (clip)', kind: 'video', url: PRESET_BASE + '/emo-denino.mp4' },
  { id: 'custom', name: 'Custom sound or clip (upload)', kind: 'custom' }
];
```

**The first entry is what a first-time visitor gets**, so ordering is the whole of the
default-preset logic. To add another, upload the media to the `tools-static` bucket
under `presets/` and add one `{ id, name, kind: 'audio' | 'video', url }` object —
nothing else changes.

Preset media lives on R2, never in this repo: anything committed here is published in a
public repo as well as on the site. Files on that bucket are world-readable by design,
so a preset is a plain downloadable URL and it is baked into every video rendered with
it. Only ship clips you have the rights to redistribute.

## Known limits

- **URL input needs a CORS-friendly host.** The browser does the fetching, so plenty of
  image hosts will refuse. Uploading always works; the tooltip says so.
- **Volume boost only affects sound presets.** A clip preset keeps its own audio, so the
  switch disables itself and explains why rather than pretending to do something.
- **A clip longer than 60 s still gets cut.** The duration cap exists to keep phones
  from running out of memory mid-render, so a clip past it is trimmed and the field says
  so. Keep hosted clips under a minute.
- **Duration is measured in the browser.** If a clip's metadata cannot be read (an odd
  container, a network hiccup), the field stays editable and says so rather than locking
  to a wrong number.
- **iOS memory.** A long render plus a 32 MB wasm can run a phone out of memory. Duration
  is capped at 60 s and long renders warn on iOS.
- **First load is ~32 MB.** Cached immutably after that.

## Analytics

GA4 `G-DYME377V2S`, the same property as the rest of bookhockeys.com. Two things are
measured: the page view, and a `baited_render` event when a render **finishes** — with
the preset id, bait kind, mode, duration, watermark flag and version. Page views say
people arrived; the render event says they actually made something.

No bait, no filename and no rendered video is ever sent anywhere. That part of the page
is unchanged: ffmpeg runs in the browser and your media never leaves it.

- **Per-device opt-out:** `?ga=off` once on this device, remembered in localStorage;
  `?ga=on` to undo. Used because the house IP is dynamic, so an IP filter cannot work.
- **Consent Mode v2:** storage defaults to denied. Visitors whose browser timezone looks
  EU/EEA/UK/CH get a banner and must opt in; everyone else is granted without one. The
  decision is stored under the site-wide `greenline-consent` key, so a choice made on any
  bookhockeys.com page carries over here. "Cookie settings" in the footer reopens it.

## What this is not

A clean-room rebuild of a page layout and an ffmpeg recipe. None of the original site's
code, branding, watermark or preset media is used here — the mark, the wordmark, the
art and all the code are ours.

---

## Changelog

### v0.1.7 — 2026-12-10

An animated GIF bait never worked at all, on a format the page advertises.

- **Fixed: `.gif` bait failed outright.** Both image recipes passed `-loop 1`, which
  belongs to ffmpeg's image demuxer; a GIF goes through the gif demuxer, which takes
  `-ignore_loop` instead, so every GIF render exited 1 with "the bait or the sound may
  be in a format it cannot read". GIF bait now works with a sound preset and with a
  clip preset.
- **"Loop the bait" now covers GIFs**, where it genuinely means something: on, the GIF
  repeats until the duration is up (15 s asked, 15.00 s out); off, it plays once and the
  video is as long as the GIF (2.00 s). A still jpg or png still disables the switch,
  because `-loop 1` already holds it for the whole duration, so there is nothing to loop.
- The self-check counts its own spec and non-spec references now, so the summary line
  cannot drift out of date as references are added.

### v0.1.6 — 2026-11-29

A video bait used to end the whole render early. Now there is a switch for it.

- **"Loop the bait to fill the duration"**, off by default so the shipped recipes are
  untouched. On, a video bait repeats silently until Duration is up with the preset
  sound over it. Measured: a 3 s bait asked for 20 s gives 2.99 s off, 20.00 s on.
  The switch disables itself, with a reason, for an image bait or a clip preset,
  where looping means nothing.
- **Fixed: a `.webm` bait with a sound preset failed outright.** That path stream-copied
  the video, and VP8/VP9 cannot be copied into an mp4, so it exited 1 with "the bait or
  the sound may be in a format it cannot read" — on a format the page advertises.
  Anything that is not an mp4-family container is now re-encoded.
- The self-check carries two more reference arrays for these paths, so it is now 8:
  the six from PLAN 1.4 unchanged, plus looped and re-encoded.

### v0.1.5 — 2026-11-06

An antislop pass, plus the iOS home-screen bug that pass turned up.

- **iOS home screen was broken.** The page declares `apple-mobile-web-app-capable`
  with a `black-translucent` status bar but had no `env(safe-area-inset-*)`, so from
  the home screen the header sat under the iPhone clock. Added `viewport-fit=cover`
  and safe-area padding on the header, main, footer, consent banner and toast.
- **Added `manifest.webmanifest`** plus a 512px icon, so Android gets a real install
  instead of a bookmark. iOS was always driven by the `apple-*` tags.
- **Input and outline-button borders failed non-text contrast.** `#33383e` measured
  1.56:1 against the field fill and 1.37:1 against the card, so a field had no findable
  edge. Both border tokens are now `#6a7179` (3.74:1 and 3.27:1). This is a deliberate
  change to two design-B tokens; everything else in the palette already passed.
- **Tap targets.** The 15px tooltip dots, the 28px switches and the small footer link
  now carry 44px touch areas behind their unchanged visuals, with extra label clearance
  so those areas never overlap the control underneath.
- **Removed em dashes from user-facing text** (title, meta, tooltips, error messages,
  preview separators). Code comments still have them.

### v0.1.4 — 2026-10-10

Added analytics, because there was no way to tell whether anyone was using the thing.

- GA4 on the shared bookhockeys property, with the standard per-device `?ga=off` opt-out
  and Consent Mode v2 defaults copied from the newer pages on the site.
- A `baited_render` event on a **completed** render, carrying preset, bait kind, mode,
  duration, watermark and version. A page view only proves someone looked.
- Footer "Cookie settings" link reopens the consent banner.
- Media still never leaves the browser; only the counters are new.

### v0.1.3 — 2026-09-20

Duration and clip presets used to fight each other. A clip never loops, so the random
9–23 default was silently cutting the ending off a 15 s clip — which, on a bait-and-switch
clip, is the whole joke.

- Choosing a clip preset now **measures the clip and locks Duration to its real length**,
  so it always plays whole. Applies to hosted clips and to your own uploaded ones.
- Sound presets are unchanged: you set the duration, the sound loops to fill it.
- A duration you typed is remembered as yours. The number a clip forces into the field is
  the clip's, is never saved over yours, and your value returns when you switch back.
- If a clip's length cannot be read, the field stays editable and explains why instead of
  locking to a guess.

### v0.1.2 — 2026-09-20

Added the first hosted **clip** preset, so both preset modes now ship with something
real rather than only the sound one.

- **Emo Denino (clip)** — bait holds for 5 frames, then hard-cuts to the clip with its
  own audio. 15.4 s, 720p source, downscaled to 854x480 by the render.
- Preset labels now say which mode they are, `(sound)` or `(clip)`, because the two
  behave differently enough that the name should tell you.
- Moaner stays first, so it remains the default: it works with any bait and respects
  the Duration setting, which a clip does not.

### v0.1.1 — 2026-09-19

Gave the tool something to do on first load. v0.1.0 opened with nothing but an upload
button, so the first run needed you to go and find a file before the tool did anything
at all.

- **Moaner** ships as the default sound preset, hosted on R2 beside the ffmpeg core and
  fetched at render time. Custom upload is still there, one place down the list.
- `PRESET_BASE` + a first-in-the-list convention, so adding the next preset is an upload
  and one line.

### v0.1.0 — 2026-09-19

First release. The point of building it was to have a troll-video maker that works on
day one with nothing bundled and nothing uploaded, so the whole tool is one static file
plus a pinned ffmpeg.

- Bait by URL, file picker, drag-and-drop or paste, with a thumbnail so you can see it
  parsed before spending a render on it.
- Custom sound/clip upload as the shipped preset, with a data-driven registry ready for
  hosted presets later.
- Duration 1–60 s, starting on a random 9–23 each visit; change it once and it is
  remembered, along with your preset and switch positions.
- Optional burn-in "baited" badge, off by default, bottom-right from frame 10.
- Cancel during a render, and pipeline failures land in a red banner with the real
  reason instead of quietly replacing the progress text.
- The ffmpeg core is checksum-verified before it is allowed to run.
