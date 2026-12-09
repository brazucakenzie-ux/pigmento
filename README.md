# Pigmento

> *Paint simply. Create boldly.*

Pigmento is a painting app for Windows 11 with the classic Paint layout. It also has layers, more than 150 editable shapes, 50 brushes with a brush designer, live adjustments and filters, animation and 3D models, for when you want them.

![Pigmento with a row of strokes from its brush library](docs/screenshots/brushes.png)

## Features

- **Everything Paint does:** pencil, brush, eraser, fill, colour picker, magnifier, text, line and curve, rectangles, ellipses and polygons, with palettes of up to 256 custom colours in a Colours panel. You can also select, crop, resize, rotate and flip, copy and paste, print, and set the picture as your desktop background.
- **Two modes:** Simple keeps the Paint essentials, and Full adds everything below. Switch at any time.
- **Layers:** groups, 15 blend modes, opacity, merging and flattening, and editable shape layers. Projects (`.pigm`) keep all of it. PNG, JPEG, WebP, BMP and GIF open and save too.
- **Selections:** rectangle, ellipse, free-form, polygon, magic wand and colour range; add, subtract and intersect; feather, grow, shrink and border; saved selections; free transform with skew and perspective.
- **Shapes:** more than 150 shapes with sliders, gradient and pattern fills, dashes and arrowheads, and a pen for your own paths. Shapes can go into My shapes, travel as shape packs, and come in from SVG.
- **Brushes:** 50 brushes with pressure, tilt and speed dynamics, a stabiliser, symmetry, and Shift for straight lines. There are retouch tools (smudge with finger painting, blur, sharpen, dodge and burn, sponge, clone stamp and liquify) that build up like paint and can work on a layer of their own, and you can stroke outlines and paths with any brush.
- **Brush Designer:** make your own brushes from a built-in tip, the selection, a PNG or a tip you draw, with grain textures and response curves. Share them as brush packs (`.pigmbrush`).
- **Effects:** 11 adjustments and 11 filters with a live preview. They work on the selection, and run in the background with progress on big pictures.
- **Animation:** cut a piece out of a layer and move, turn, stretch, skew and fade it with keyframes, with easing, curved motion paths and a movable pivot. You can also draw frame by frame with onion skin, on a layer or on a piece (so it can flap, flicker or blink while it moves). A timeline shows it all, and it exports as an animated GIF or an MP4 video.
- **Pieces in 3D:** tilt and turn a piece like a sheet of paper in front of a camera, shade it by a light, and paint on it wherever it is. Hinge pieces edge to edge and fold them into boxes. Tile pieces into scrolling backgrounds that can start off the canvas, and pan or push the camera so near things pass faster than far ones.
- **Paths, trails and loops:** send a piece along a path you draw, facing the way it goes, and draw the path on or erase it behind the piece as it travels. Pieces leave trails: smoke, a comet's tail, sparks, speed lines or fading copies of themselves. A layer's drawings and a piece's moves loop for as long as the timeline runs, and wheels and fans spin forever, fitted so a looping GIF never jumps.
- **3D models:** build low-poly models from shapes, extruded and spun outlines, and face-by-face polygon editing (extrude, inset, bevel, loop cut, mirrored edits). Paint on them with any brush, on the model or on its texture laid flat beside it, and animate them like any piece, with parts that move or spin on their own. Models come in from Blender and other apps as glTF or OBJ, and go back out the same way.
- **AI assistants:** any AI assistant that speaks the Model Context Protocol (Claude, Copilot in VS Code, Cursor and others) can use Pigmento while you watch. It can look at the picture, paint, edit, animate, build and paint 3D models, and export. Each change is an undo step of its own, Settings → AI assistants decides what assistants may do, and one shortcut stops them. The [tool reference](docs/mcp.md) lists all 43 tools.
- **View aids:** zoom, rulers, gridlines and pixel grid, guides and snapping, turning the view, and a reference image.
- **Made for everyone:** keyboard-friendly throughout (F6 moves between regions), with customisable shortcuts and an adjustable interface size. There are six themes, each in light and dark, including high contrast, and the app passes an automated WCAG 2.1 AA check.
- **Safe with your work:** autosave and recovery, plain-language errors, a log for problems, and checks before pictures too big for memory.

| | |
|---|---|
| ![The Shapes tab and its gallery](docs/screenshots/shapes.png) | ![The Brush Designer's dynamics](docs/screenshots/brush-designer.png) |
| ![A drop shadow previewed live](docs/screenshots/effects.png) | ![A piece moving along its path, retimed on the timeline](docs/screenshots/animation.png) |
| ![A shaded box folded from six hinged pieces, turned in 3D with the Perspective plane tool](docs/screenshots/pieces-3d.png) | ![A rocket following a drawn path and leaving smoke, the path erased behind it, and a windmill turning](docs/screenshots/trails.png) |

![The model editor painting a low-poly plane: its body's texture flat on the left, the plane on the right, a stripe and a 7 on its side](docs/screenshots/models.png)

![An AI assistant painting a scene through MCP: its name in the title bar, its undo steps and Assistant activity](docs/screenshots/assistants.png)

The [user guide](docs/user-guide.md) explains everything; it's also in the app under Help → User guide.

## Made with Pigmento

Drawings and animations painted in Pigmento.

![A knight on a horse in blue and gold, riding through a windswept green valley beside a river, with smoke rising from a fire in the distance under a hazy sun](docs/gallery/knight-by-the-river.png)

[![A small boat crossing a deep blue sea under a bright sky with clouds, leaving a white wake](docs/gallery/boat-at-sea.webp)](docs/gallery/boat-at-sea.mp4)

*A boat at sea, animated in Pigmento. Click it for the [MP4](docs/gallery/boat-at-sea.mp4).*

## Installing

Download the latest version from the [Releases page](https://github.com/brazucakenzie-ux/pigmento/releases/latest) (Windows 11, 64-bit), or build it yourself (see below). There are two ways to run it:

- **`Pigmento-Setup-<version>.exe`** installs Pigmento for your user account only, with no administrator rights needed. It adds Start menu and desktop shortcuts, opens `.pigm` projects, and adds Pigmento to "Open with" for PNG, JPEG, BMP, GIF and WebP. It never changes your default image viewer. If Pigmento is already installed, it first asks whether to update it, reinstall the same version or go back to an older one (No changes nothing), and your settings, brushes, shapes and palettes are kept either way. A silent install (`/S`) doesn't ask. Uninstall it from Settings → Apps.
- **`Pigmento-<version>-portable.exe`** runs without installing.

The builds aren't code-signed, so Windows SmartScreen may warn the first time. Choose **More info → Run anyway**.

Each release also has `Pigmento-<version>-SHA256SUMS.txt`. To check a download, run `Get-FileHash <file>` in PowerShell and compare the hash with the one listed there.

Pigmento keeps its settings, your shapes, brushes and patterns, recovery copies and its log in `%APPDATA%\Pigmento`.

## Building from source

You need Windows 11, [Node.js](https://nodejs.org) 26 (with npm 11) and Git. Nothing else is installed system-wide. Run these in PowerShell:

```powershell
npm install          # dependencies
npm run dev          # start the app with hot reload
npm run build        # production build into out/
npm start            # run the production build
npm run dist         # build dist/Pigmento-Setup-<version>.exe, the portable exe and their SHA-256 checksums
```

| Command | What it does |
|---|---|
| `npm run check` | Lint, type-check, unit tests and end-to-end tests. Must pass before a change is done |
| `npm test` | Unit tests (Vitest) |
| `npm run e2e` | Builds, then runs the end-to-end tests (Playwright driving the Electron app) |
| `npm run smoke:installed` | Installs the built installer, smoke-tests the installed app, then uninstalls it |
| `npm run icons` | Regenerates `build/icon.ico` and the PNG icons from `resources/logo.svg` |
| `npm run notices` | Regenerates `THIRD-PARTY-NOTICES.md` (the full licence texts shipped with the app) after adding or updating a package the app bundles; the build fails if it's out of date |
| `npm run mcp-docs` | Regenerates `docs/mcp.md`, the AI assistants' tool reference, from the tools themselves; a unit test fails if it's out of date |
| `npm run lint`, `npm run typecheck` | ESLint and TypeScript on their own |

The end-to-end tests use a temporary profile, so they never touch your real settings. A few extras are opt-in:

| Variable | Effect |
|---|---|
| `PIGMENTO_E2E_CLIPBOARD=1` | Also tests the real Windows clipboard (it overwrites what you copied) |
| `PIGMENTO_SCREENSHOT=1` with `PIGMENTO_SCREENSHOT_DIR=<folder>` | Saves screenshots of the interface for review |
| `PIGMENTO_UPDATE_GOLDEN=1` | Rewrites `tests/golden/` after an intended change to a built-in shape or brush |

Release builds are made on GitHub by `.github/workflows/release.yml` when a version tag is pushed. [docs/releasing.md](docs/releasing.md) explains how to cut a release and how code signing through SignPath Foundation is turned on.

## How it's built

Pigmento is an Electron app. Its React interface sits on a painting engine written in plain TypeScript, which never imports React:

- **Pixels:** pictures live in tiled surfaces (256 px tiles, copy-on-write), so undo stores only the tiles that changed.
- **Heavy work:** decoding, flood fill and filters run in Web Workers.
- **Security:** the window runs with context isolation and a sandbox, a strict Content Security Policy, a typed preload bridge, and no remote content.

[`PLAN.md`](PLAN.md) has the full architecture and the milestone checklist, and [`CLAUDE.md`](CLAUDE.md) has the conventions. The file formats are documented in [`docs/project-format.md`](docs/project-format.md), [`docs/shape-format.md`](docs/shape-format.md), [`docs/brush-format.md`](docs/brush-format.md) and [`docs/palette-and-svg.md`](docs/palette-and-svg.md).

## Licence

Pigmento is free and open-source software under the [MIT licence](LICENSE): you may use, copy, change and share it, including in other projects, as long as the copyright notice and licence go with it. It comes with no warranty.

Pigmento's own code, logo, cursors and palette are original work. Third-party components and their licences are listed in [`LICENSES.md`](LICENSES.md); they're also shown in the app under Help → About Pigmento.

See [`CHANGELOG.md`](CHANGELOG.md) for what's in each version.
