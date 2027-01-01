# BookHockeys

Personal site of streamer Book Hockeys. Live at **[bookhockeys.com](https://bookhockeys.com/)**. Static, no backend, hosted from `main` on GitHub Pages.

## Layout

| Path | What it is | Versioned in |
| --- | --- | --- |
| `/` | Landing page — Kick + Twitch links over the brand video | this README |
| `/bigtext/` | Fullscreen large-text display with theme picker, screenshot export, copy/share, ALL CAPS toggle | [`bigtext/README.md`](bigtext/README.md) |
| `/greenline/` | Green Line Theory auto-tester (in-browser, BlazeFace + MoveNet) | [`greenline/README.md`](greenline/README.md) |
| `/photochop/` | PhotoChop — browser image editor with layers, masks, selections and live effects. Pixels never leave the device; a network log in the app proves it. Built from `photochop/app/` (Vite + TypeScript); the built app is committed | [`photochop/README.md`](photochop/README.md) |
| `/troll/` | Baited — troll video maker. Bait + a sound or clip preset rendered to an MP4 in the browser with ffmpeg.wasm, nothing uploaded | [`troll/README.md`](troll/README.md) |
| `/stacked/` | Stacked — multi-stream viewer for Kick. Up to 8 embeds as a grid, row, stack or focus layout with drag-to-resize gutters and drag-to-swap tiles, one audible at a time; channels and layout live in the `#` so the URL is the share link | [`stacked/README.md`](stacked/README.md) |
| `/basis/` | Basis - options cost-basis averager. Log every fill of one options position, see the running average with fees, work out how many contracts at today's price reach a target average, and chart the contract's daily close since your first fill. Fills stay in the browser | [`basis/README.md`](basis/README.md) |
| `/games/gravity-golf/` | Gravity Golf - mini golf in space. Pull back, let go, and bend the shot around planets into the cup. Ten holes, three difficulty levels, scores kept in the browser. Built files only; the source is a separate project | [`games/gravity-golf/README.md`](games/gravity-golf/README.md) |
| `/games/calm-lanes/` | Calm Lanes - a calm, predictable bowling game with no timer and no losing. Ten frames, a paint mode or an endless lane, with adjustable sound, movement and colour. Built files only; the source is a separate project | [`games/calm-lanes/README.md`](games/calm-lanes/README.md) |
| `/games/sleepthief/` | Sleep Thief - a 3D moving-day game. Drive the truck round a toy Manhattan and get seven twin mattresses out of seven difficult buildings. Needs a keyboard. Built files only; the source is a separate project | [`games/sleepthief/README.md`](games/sleepthief/README.md) |
| `/gifclipper/` | GIF Clipper — install page for the Kick GIF Clipper Tampermonkey add-on (record / rewind a live Kick stream, trim, crop, caption, export GIF or WebM). Hosts the `.user.js` that installs and updates come from; it is a byte-for-byte copy of the source in the userscripts repo, re-copied on every release | [`gifclipper/README.md`](gifclipper/README.md) |
| `/clipyoink/` | Clip Yoink — Kick clip downloader. Paste a clip link, get the MP4: Kick's own file when it has one, otherwise the clip's stream segments stitched back together in the browser with an ffmpeg.wasm stream copy (no re-encode). Nothing uploaded; plain-language terms page at `/clipyoink/terms.html` | [`clipyoink/README.md`](clipyoink/README.md) |
| `/stumble/` | Stumble — Kick Discovery: roll a random live Kick streamer. One big Roll button with a countdown ring you can pause, stretch or lock; filters (viewers, language, category, uptime, title, tier, your own tags) and an Underdogs bias toward small streams; saved / hidden streamers with per-streamer notes and tags, history, three themes. Works signed out from localStorage; Sign in with Kick syncs through the separate `stumble-worker` (Cloudflare Worker + Durable Objects) | [`stumble/README.md`](stumble/README.md) |
| `/shoovlator/` | Toy translator that re-writes English with stacked comparatives and redundant fillers | inline `<meta name="version">` on the page |
| `/fish/` | Protest-style landing page: LET US !FISH — donut let Lake Shoovy dry up. Poster, demands, copyable chants, share button. Static, no analytics | inline `<meta name="version">` on the page |
| `/hantavirus/` | War-monitor-style global hantavirus surveillance dashboard — Leaflet world map + severity-color pins + curated public-health social feed | [`hantavirus/README.md`](hantavirus/README.md) |
| `/fortress/` | Fortress Watch: claim tracker for the Pentagon's FORTRESS America plan and the 2026 stock-up warnings. Every claim stamped FACT / CONFIRMED / REPORTED / RUMOR / SPECULATION / DEBUNKED, every outlet rated 1 to 5 with a reason; theories rail, signed analysis, official guidance table, and an auto-collected news wire refreshed every 6 hours by `.github/workflows/fortress-refresh.yml` | [`fortress/README.md`](fortress/README.md) |
| `/kick/mastuhsplinter/` | KickPocketed — public-record page on the MastuhSplinter gifted-sub chargeback: who got hit, how much, the ban wave, on-stream evidence, and 18 nights transcribed beside chat. Data-driven from one `data.json`; night pages are generated | [`kick/mastuhsplinter/README.md`](kick/mastuhsplinter/README.md) |

Site-wide assets live at the repo root: `robots.txt`, `sitemap.xml`, `llms.txt`, `CNAME`, favicon set, `og-card.jpg`, `poster.jpg`, `bookmentions.mp4`, `logo.png`. Additional rotating background clips live in [`clips/`](clips/) — see "Adding background clips" below.

## Adding background clips

The home page plays a rotation of background videos behind the page. The original `bookmentions.mp4` always leads off; everything else is loaded from `clips/playlist.json`.

1. **Drop the raw video** into `clips/source/`. Any format ffmpeg can read works: `.mp4`, `.mov`, `.webm`, `.mkv`, `.avi`, `.m4v`. The folder is gitignored, so the original never ships.
2. **Run the build script** from the repo root:
   ```
   python .scripts/build-clips.py
   ```
   It transcodes each raw clip to 720p30 H.264 + 128 kbps AAC stereo (~1 Mbps video + ~128 kbps audio, faststart) into `clips/<slug>.mp4`, then regenerates `clips/playlist.json` in alphabetical order. Audio is preserved so the "TAP FOR SOUND" button on the page works for each clip.
3. **Commit** the new `clips/*.mp4` and the updated `clips/playlist.json`.

Re-runs are idempotent — a clip is only re-encoded if its source file is newer than the existing output. If you want to drop a clip from rotation, delete it from `clips/` and re-run the script.

**Rotation order (enforced on every build):**
1. `/clips/hampton.mp4` is always slot 1.
2. The clip with the most recent `clips/source/<name>.<ext>` mtime is always slot 2 — drop in a new clip and it jumps to the front of the rotation after hampton.
3. `/bookmentions.mp4` is always slot 3.
4. Everything else fills slots 4+, preserving the existing `clips/playlist.json` order so manual reorders within the tail survive re-runs. When a new clip takes slot 2, whatever used to be at slot 2 slides past bookmentions into slot 4 or beyond.

To force a specific order in slots 4+, edit `clips/playlist.json` directly — the script will respect your ordering there as long as the pinned slots stay pinned.

## Analytics & privacy

- Google Analytics 4 (`G-DYME377V2S`) is shared between `/` and `/greenline/`.
- EU/EEA/UK/CH visitors (detected by browser timezone) get a consent banner and analytics is denied by default. Everyone else has analytics granted with no banner.
- The decision is stored in `localStorage` under the key `greenline-consent` and persists across both pages — accept or reject once and you're set site-wide.
- A small "Cookies" link in the bottom-right of the home page (and the footer of `/greenline/`) clears the decision and re-shows the banner.

## Changelog — /fish

### v0.1.3 — 2026-09-12
- The sinkhole sticker at the hero's bottom-left hung below the section edge and got clipped. Replaced it with a second donut that sits fully inside the hero. The sinkhole still appears in The Situation card.

### v0.1.2 — 2026-09-12
- Removed the two water cut-outs (droplets, splash) that sat on the left of the hero; they were the weakest cuts from the sticker sheet and read as smudges. The left side now uses the clean elements instead, spread apart: the kayak leans in a third of the way down the hero, the sinkhole sits at the hero's bottom-left corner, and a mirrored plug pokes in at the bottom-left of the Demands section. Right side unchanged (plug, donut, sign).

### v0.1.1 — 2026-09-12
- Re-cut the plug, sinkhole and kayak from the text-free source scene instead of the sticker sheet. The plug and kayak now come from hue masks (the only blue and purple objects in the frame), so their edges are clean instead of ragged, and the sinkhole is a feathered photo crop rather than a jagged cut-out. The kayak now leans into the Demands section; it had been dropped in v0.1.0 because the sticker-sheet cut was unusable.

### v0.1.0 — 2026-09-12
- First release. Protest-style landing page around the LET US !FISH poster: chant ticker, poster on a picket stick, cardboard story and demands, copyable chants, share button. Static, no analytics.

## Changelog — home page

### v0.1.21 — 2026-12-27
- Added an **AI Games** button to the launcher row, after Arm Thing. It opens the new list of AI-built streamer games at `/games/`, where people can also send in their own.

### v0.1.20 — 2026-12-11
- Added an **Arm Thing** button to the launcher row, next to GIF Clipper. It opens the new GIF gallery at `/arm/`, so people can find it from the home page instead of needing the link.

### v0.1.19 — 2026-10-10
- Added a **Clip Yoink** button to the small links row, right after GIF Clipper, so people who land on the home page can find the new Kick clip downloader. Its icon (`links/clipyoink.svg`) is the Clip Yoink "Y" mark in the page's orange on black. Also listed the new page in `sitemap.xml` (with its share card) and `llms.txt`.

### v0.1.18 — 2026-10-02
- Added a **GIF Clipper** button to the small links row, right after Baited, so people who land on the home page can find the clip-to-GIF add-on for Kick. Its icon (`links/gifclipper.svg`) is the same lime GIF badge as the GIF Clipper page's favicon.

### v0.1.16 — 2026-07-22
- Rewrote `404.html` with a video-background Windows-XP-error meme aesthetic. `404-bg.mp4` (1.07 MB, 1280×536, 12 s, 707 kbps H.264 + faststart, no audio, re-encoded from a 3.6 MB source) loops as full-bleed background under the same two neon-green tint overlays the home page uses. Two lines of Luckiest Guy centered: giant "404" over a smaller "TOUCH GRASS". Dropped the previous splat + "That page isn't here." + GO HOME button combo — the joke IS "you found nothing, go outside instead," so we don't offer the button back. `noindex` + canonical still point to `/`.

### v0.1.15 — 2026-06-12
- Build script now enforces a pinned rotation order: slot 1 = `hampton.mp4`, slot 2 = the clip with the most recent `clips/source/` mtime, slot 3 = `bookmentions.mp4`, slot 4+ = everything else preserving existing order. Drop in a new clip and it auto-jumps to slot 2; the previous slot-2 clip slides past bookmentions to slot 4+. Replaces the old `HEAD_CLIPS = [bookmentions]` lead-off behavior.
- Regenerated `clips/playlist.json` under the new rule. New rotation: hampton → vitaly1 → bookmentions → mayatv → 1lei235-edit → alyb → frnd69 → gracey → santi2 → vitaly2.
- Changed the `<video>`'s default `<source>` to `clips/hampton.mp4` so the first clip the visitor sees actually matches slot 1. Regenerated `poster.jpg` from hampton at t=0.5 s so the LCP placeholder matches the first frame the user is about to see.

### v0.1.14 — 2026-06-12
- Repointed the BigText launcher link to the local `/bigtext/` path, matching the same `bookhockeys.com/<subfolder>` pattern as Green Line and Shoovlator.

### v0.1.13 — 2026-06-12
- Fixed a transition glitch where the background flashed the first frame of `bookmentions.mp4` between every rotation clip. The cause: `poster="poster.jpg"` (a frame from bookmentions) was still set on the `<video>`, and Chrome re-displays the poster every time you swap `src` and call `load()`. Now the JS controller removes the poster attribute after the first `playing` event — keeps the LCP win on initial page load, drops it before any clip transitions happen.

### v0.1.12 — 2026-06-08
- Reordered the secondary launcher row so SpaceX and Anduril sit next to each other at the end (the two IPO trackers cluster). New order: BigText, Green Line, Shoovlator, SpaceX, Anduril.

### v0.1.11 — 2026-06-08
- Added a small secondary launcher row under the KICK / TWITCH buttons linking to the rest of the site family (Anduril, BigText, Green Line, Shoovlator, SpaceX). Each chip has the target site's own favicon on the left + name on the right. Sized clearly smaller than the main buttons (14 px Luckiest Guy, thin border, light shadow) so the streaming buttons stay the focal point. Favicons copied locally into `links/` (~5 KB total) to avoid third-party requests.

### v0.1.10 — 2026-06-05
- Fixed the 404 splat overflowing into the "That page isn't here." headline below. The splat was sized 140% of the 404 text wrap with translate-centered absolute positioning, so its bottom edge extended past the wrap and covered the headline. Now: the wrap has its own padding and the splat is `object-fit: contain`'d inside, so it stays within its container. Added defensive `z-index: 1` on the headline and button so any future overflow can't hide them.

### v0.1.9 — 2026-06-05
- Added the white logo splat behind the "404" on `404.html`. Extracted from `logo.png` via a tiny Pillow flatten (all non-transparent pixels → white) into `splat.png` (32 KB) + `splat.webp` (15 KB), then dropped in via `<picture>` behind the number with the same `drop-shadow(6px 8px 0 rgba(0,0,0,0.5))` as the home logo. Sized 140% of the text so the splat pokes out around the 404 edges.

### v0.1.8 — 2026-06-05
- Added a branded `404.html`. Previously bookhockeys.com served GitHub Pages' generic Helvetica "Page not found" page for unknown paths. Now: neon green, Luckiest Guy "404", "That page isn't here", and a GO HOME button matching the home page's button style. `noindex` so 404 hits don't get indexed. `canonical` points to the home page. Covers `/greenline/` and any other future subpath that 404s.

### v0.1.7 — 2026-06-05
- Build script now preserves manual playlist ordering. Previously it re-sorted `clips/playlist.json` alphabetically on every run, so any manual reorder got blown away. Now: HEAD clips stay pinned to the top, existing body order is preserved for clips still on disk, newly-encoded clips are appended to the end, removed clips drop out. Reorder by editing `clips/playlist.json` directly.
- Reordered rotation to lead the new clips with `mayatv` before `1lei235-edit`.

### v0.1.6 — 2026-06-02
- Fixed the KICK button icon. The old path was the full Kick wordmark squeezed into 28×28 px, which rendered as garbage pixels. Replaced with the official Kick brand "K" glyph from SimpleIcons — proper 24×24 viewBox, scales cleanly at icon size. Added `aria-hidden="true"` since the visible "KICK" text already names the link.

### v0.1.5 — 2026-06-02
- Replaced the corner `v0.1.x` tag with a proper centered `<footer>` at the bottom of the page. Same minimal style — small, system font, ~60% opacity — but easier to spot than the bottom-left corner placement. The "Cookies" link stays at bottom-right.

### v0.1.4 — 2026-06-02
- Build script now preserves audio. Transcodes the audio track to 128 kbps AAC stereo at 44.1 kHz instead of stripping it. Rotation clips will play their original audio when the user taps for sound. Roughly +1 MB per minute of clip versus the audio-less v0.1.3 encode.

### v0.1.3 — 2026-06-02
Background video is now a playlist instead of a single looping file.
- New `clips/` folder with `playlist.json` driving the rotation. The original `bookmentions.mp4` stays at the repo root and always leads off; everything else lives in `clips/`.
- New `clips/source/` drop folder (gitignored) — drop raw videos in any format, run `.scripts/build-clips.py`, and they get transcoded to web-friendly 720p30 H.264 (~1 Mbps, no audio, faststart) and added to the rotation.
- New `.scripts/build-clips.py` orchestrates the transcode + playlist regeneration. Idempotent on re-runs.
- JS controller in `index.html` reads `/clips/playlist.json` after page load, takes over from the `<video loop>` fallback, and advances to the next clip on each `ended` event. If the playlist fails to load, the built-in loop keeps the original video cycling on its own — graceful degradation.

### v0.1.2 — 2026-05-08
Performance pass driven by a Lighthouse audit. Mobile perf score went from 74 to ~95 and LCP from 5.9 s to under 2 s.
- **Logo**: re-encoded at 1120×862 (was 3900×3000, displayed at max 560 px). PNG dropped from 521 KB to 142 KB. Added a 47 KB WebP variant served via `<picture>`. Added explicit `width`/`height` attributes plus `fetchpriority="high"` and `decoding="async"` so it lands as the LCP target without layout shift.
- **Background video**: switched `preload="metadata"` to `preload="none"`. Even with the metadata hint Chrome was pulling ~3.6 MB on first load before LCP fired. The video still autoplays once the browser is ready; the poster covers the gap.
- **Audio toggle button**: removed the `aria-label="Toggle sound"` so the visible button text ("TAP FOR SOUND" / "TAP TO MUTE") becomes the accessible name. Resolves Lighthouse's `label-content-name-mismatch` warning.
- Bumped visible version tag to v0.1.2.

### v0.1.1 — 2026-04-28
- Added a small `v0.1.1` tag in the bottom-left corner of the page (mirrors the "Cookies" link on the right). Same understated style — system font, 55% opacity — so it doesn't fight the brand.

### v0.1.0 — 2026-04-27
First proper release of the landing page. Brings it up to the same baseline `/greenline/` already had:

- Added `<meta name="description">`, `theme-color`, `canonical`, `robots`, Open Graph and Twitter card meta.
- Added JSON-LD `WebSite` + `Person` with `sameAs` pointers to Kick and Twitch.
- Generated `og-card.jpg` (1200×630) — the splat logo on the neon green background — for share previews.
- Wired up Google Consent Mode v2 + GA4. Consent decision is shared site-wide via the `greenline-consent` localStorage key.
- Re-muxed `bookmentions.mp4` with `+faststart` (no re-encoding). The metadata atom moved from 98.6% to 0% of the file, so browsers can begin playback almost immediately instead of pulling the full 19 MB first.
- Switched the background `<video>` to `preload="metadata"` + `poster="poster.jpg"` so mobile sees a still frame instead of hammering data on first load.
- Added a `prefers-reduced-motion` opt-out for the muted-button pulse animation.

The `/greenline/` subproject is versioned independently — see [`greenline/README.md`](greenline/README.md) for its changelog.

The `/photochop/` subproject is versioned independently — see [`photochop/README.md`](photochop/README.md) for its changelog.
