# PhotoChop

A browser image editor with layers, masks, selections and (from 0.3.0) live effects. Everything happens on your device: no account, no upload, no server, and a network log in the app that proves it.

Live at **[bookhockeys.com/photochop](https://bookhockeys.com/photochop/)**. Also available as one self-contained file, [`photochop.html`](https://bookhockeys.com/photochop/photochop.html), for keeping offline.

PhotoChop is inspired by [OpenShop](https://github.com/SysAdminDoc/Openshop) (MIT). No code is shared; the plan in [`PLAN.md`](PLAN.md) explains what OpenShop gets right, what PhotoChop does differently, and the phase-by-phase roadmap to the same abilities. MIT licensed, see [`app/LICENSE`](app/LICENSE).

## Layout

| Path | What it is |
| --- | --- |
| `index.html`, `assets/`, `sw.js`, `manifest.webmanifest`, icons | The built app, served as-is by GitHub Pages. Rebuilt from `app/` on every release and committed. |
| `photochop.html` | Single-file build of the same version. |
| `app/` | Source: Vite + TypeScript + Preact. `npm run build` writes the files above into this folder. |
| `PLAN.md` | Product plan, decisions, roadmap. |
| `design-preview.html` | The three design directions that were considered (B Graphite was chosen). |
| `reference/openshop-inventory.md` | Exhaustive inventory of the reference app, used as the parity checklist. |

## Working on it

```
cd app
npm install
npm run dev        # local dev server
npm test           # Vitest: unit (Node) + browser (Chromium) projects
npm run build      # writes ../index.html, ../assets, ../photochop.html, ../sw.js
npm run e2e        # Playwright: smoke, offline, poster, selection, transform, effects and editors specs against a static server of the book repo
```

Releases bump `APP_VERSION` in `app/src/app/constants.ts` (the only place the version lives; the title, meta tag, About box and service-worker cache name read it), rebuild, and add an entry below. The name lives in `APP_NAME` in the same file plus the web manifest.

## Changelog

### v0.3.0 - 2026-11-30 - Live effects

Why: In most editors a filter is a one-way door: once you apply it, the original pixels are gone. This release makes every adjustment, filter and layer style a live effect that sits on the layer. Switch it off, change it next week, drag it into a different order, or copy it to another layer. Nothing is baked in until you choose Flatten.

- **Effects.** 26 adjustments (levels, curves, hue and saturation, colour balance, black and white, colour lookup tables and more), 30 filters (blur, sharpen, noise, pixelate, stylise, distort and liquify) and 10 layer styles (shadows, glows, stroke, overlays, bevel, satin).
- **Layers.** Adjustment layers and fill layers (solid, gradient, pattern), clipping masks, fill opacity, and all 27 blend modes.
- **Tools around them.** A histogram, four auto corrections that each add an editable effect, photo presets you can save and share, a watermark tool, and a Before button to compare.
- **Editors.** Dedicated editors for curves, levels, colour ranges, gradients and liquify.
- **Known limits.**
  - Speed has not been measured on real graphics hardware yet; every timing so far comes from a software renderer.
  - The split compare view lags while you drag: its "before" side catches up once you let go.
  - Reduce noise is not included.
  - There is no control yet for the document's shared light angle; turn off "Use global light" on a style to set its own angle.
  - The Curves and Levels histograms and eyedroppers read the layer before any of its effects, and the Liquify workspace shows the layer's own pixels, so effects earlier in the same stack are not taken into account there.
  - Bevel has no contour or texture options, and stroke has no pattern fill.

### v0.2.0 - 2026-11-12 - Select and transform

Why: 0.1.0 could only select boxes and ovals and move things. Real editing starts with choosing exactly which pixels you mean and then reshaping them, and the app this project measures itself against gets much of that wrong: its ellipse selects a rectangle, its perspective is a skew, its guides drift when you zoom, and cropping or rotating the canvas flattens every layer into one. This release does those jobs properly and keeps your layers.

- **Selecting.** Freehand, polygonal and magnetic lasso, magic wand, quick selection, colour range, single row and column. Add, subtract and intersect with any of them. Feather, expand, contract, smooth, border, grow and similar, each with a live preview. Refine edge for hair and soft edges, with the result as a selection, a layer mask or a new masked layer. Save selections inside the document and load them later.
- **Masks you can paint.** Brush, eraser and fill now work on a layer mask, so you can hide and reveal without erasing. Turn a selection into a mask and back.
- **Copy and paste for pixels.** Copy, cut, paste in place, paste into a selection, and layer via copy or cut.
- **Free transform.** Scale, rotate, skew, distort, perspective and warp with handles on the canvas and exact numbers in the bar. Text and shapes stay editable after scaling and rotating. With a selection, only the selected pixels move.
- **Crop and canvas.** Crop with ratios and overlays, crop beyond the edge to add room, perspective crop, straighten by drawing a line, image size, canvas size, rotate, flip, trim and reveal all. None of them flattens the document.
- **Rulers, guides and snapping.** Drag guides out of the rulers; they live in the document and stay put at any zoom. Layers snap to guides, the grid, the document and each other, with smart guides showing what lined up. A ruler tool measures distance and angle. Align and distribute work across several layers.
- **Under the hood.** Big documents fall back to the CPU when they outgrow the graphics card instead of failing. Saving large documents no longer freezes the page. Layers can be reordered by touch. Home-screen installs respect the phone's notch and home bar. Faint text now meets contrast rules in both themes.
- **Moved to later.** Undo history that survives a reload is now planned for 0.8.0 with snapshots.

### v0.1.0 - 2026-10-22 - Shell

Why PhotoChop exists: the best free browser editor around is a 1.9 MB single HTML file dressed up as Photoshop CS6, with 24 tools that answer "not implemented", filters that bake into pixels, a mobile layout that cannot open images on iPhone, and a codebase nobody can safely change. The promise underneath it is right (pixels never leave the device, real layers, honest export dialogs), so PhotoChop keeps the promise and rebuilds everything else from scratch so it stays pleasant to use and possible to maintain.

The app was planned and built under the working name Strata and renamed PhotoChop before this first release, so nothing ever shipped under the old name.

This first release is the shell: the parts every later phase stands on.

- **Start screen.** "What will you make?" with New, Open, a template grid (HD, 4K, square, story, A4, Letter, OG card and more) and Recent documents recovered from this device.
- **One quiet layout.** Graphite theme (light and dark, follows the system), one tool rail, one context bar that changes with the tool, Layers above Inspector on the right, a status bar that says when the work was last saved and how many network requests have been made. Under 820 px or on touch the tools move to a bottom dock and the panels become a sheet.
- **Search does everything.** Ctrl K opens a command palette with fuzzy matching, categories, shortcuts and recents. Every menu item is a command.
- **A real engine.** Documents are trees of raster, text, shape and group layers. Pixels live in 256 px tiles; every brush stroke records only the tiles it touched, so undo is cheap and deep. Compositing runs on WebGL2 with a pixel-identical CPU fallback (normal, darken, multiply, lighten, screen, overlay, soft light, hard light, difference, exclusion).
- **Tools.** Move, rectangle and ellipse select (real masks, marching ants follow the mask), brush and eraser (stamp engine with spacing, hardness, flow and pen pressure), fill, editable text, rectangle and ellipse shapes, hand, zoom, eyedropper.
- **Layers.** Add, group, mask, reorder by drag, blend mode, opacity, lock, visibility, rename, duplicate, merge down, rasterise, flatten. A layer's own colours are edited from its chips in the context bar and Inspector; the foreground swatch only affects what you draw next.
- **Never lose work.** Every change is autosaved to this device half a second after you stop, and a reload lands you back in the editor with everything intact.
- **Files.** Open PNG, JPEG, WebP and GIF (first frame) by drop, picker or paste. Export PNG, JPEG or WebP at any scale with a plain-language list of what that format loses. Save and reopen `.photochop` projects (a zip of JSON plus lossless layer images) that keep text and shapes editable.
- **Site standards.** Semver in the title, inline SVG favicon, OG card, apple-touch-icon, web manifest and service worker for Add to Home Screen, tooltips on every non-obvious control, no horizontal scrollbars, modals that only close on purpose, toasts at the top centre. No analytics at all.
