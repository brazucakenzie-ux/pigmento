# Changelog

All notable changes to Pigmento. Versions follow [Semantic Versioning](https://semver.org).

## [1.7.0] — 2026-12-08

A bigger colour palette, with many more custom colours.

### Colours
- **Palettes of custom colours:** up to 256 colours each in up to 64 named palettes, the same for every picture. Your custom colours become the first, "My colours".
- **The Colours panel** (in the side panel, View → Colours): Pigmento's colours, the palette in use and your recent colours, with Small, Medium or Large swatches. It shows in Simple mode too.
- **+** adds colour 1; right-click a custom colour for Use as colour 2, Move to start and Remove; drag one to put it elsewhere; and Enter, Shift+Enter, Delete and Ctrl+arrow keys do the same from the keyboard.
- The palette's **…** menu: New, Rename, Duplicate and Delete palettes, Import (as a new palette) and Export, and **Use for the top rows** in place of Pigmento's colours.
- The ribbon's custom row shows the first 11 colours of the palette in use, with a button for all of it; an empty slot adds colour 1 at once.

## [1.6.0] — 2026-12-08

Better retouching: the Retouch tools reworked, and two new ones, Sponge and Liquify.

### Strokes that build up like paint
- Blur, Sharpen, Dodge and burn, and Sponge take an area as far as **Strength** says in one stroke, and no further however often you go over it; a new stroke adds more. They no longer depend on the brush's spacing or how fast you move.
- **Sample all layers** (on Smudge, Blur, Sharpen, Dodge and burn, and Sponge) reads the picture as you see it and writes to the active layer, so retouching can go on an empty layer of its own.

### The tools
- **Blur** is a soft (Gaussian) blur that widens with the brush; a 300 px blur is as quick as a brush stroke.
- **Sharpen** works on lightness only, with no coloured fringes or halos, and **Threshold** leaves smooth areas and noise alone.
- **Dodge and burn** keep colours rich instead of washing them out or muddying them; **Protect tones** keeps them off pure white and black.
- **Sponge** (new, H): Saturate or Desaturate, keeping hue and lightness.
- **Smudge** cleans itself as Strength says (it used to pick up its own colour and turn to mud), and big brushes no longer leave stamped bands. **Finger painting** starts each stroke with colour 1.
- **Liquify** (new, Ctrl+Shift+W): Push, Twirl, Pinch, Bloat and Restore, with pixels that stay sharp. It shows as you go; Apply (Enter) makes it one undo step, Cancel (Esc) drops it, and Ctrl+Z takes back a stroke. With a selection, only the selection changes.
- The retouch tools' pen option is now called **Use pen pressure**.

### AI assistants
- `brush_stroke` can retouch along a stroke: `retouch` (smudge, blur, sharpen, dodge, burn, saturate or desaturate) and `strength`, watched and one undo step like the tools.

## [1.5.2] — 2026-12-06

### Fixed
- Dragging the timeline's or the panels' edge no longer makes the picture flicker black, and no longer shows "Something went wrong" (nothing had gone wrong).

## [1.5.1] — 2026-12-06

A right-click menu on the picture, as in Paint.

### Selections
- Right-click the picture with a selection tool (Select, Ellipse select, Free-form select, Polygon select or Magic wand) for a menu at the pointer: **Cut**, **Copy**, **Paste**, **Copy image**, **Crop**, **Select all**, **Invert selection**, **Deselect**, **Delete selection**, **Rotate** and **Flip** (with their choices), **Resize** and **Invert colours**, with their shortcuts. They act on the selection, or the whole picture when nothing is selected; the ones that need a selection are greyed out until there is one.
- The menu key or **Shift+F10** opens it at the selection from the keyboard, with any tool. Other tools keep the right button for colour 2.

## [1.5.0] — 2026-12-04

3D models: build them, paint them, animate them, and trade them with other apps.

### Models
- **Model…** (Animate tab) makes a model piece from a shape: box, wedge, pyramid, prism, cylinder, cone, sphere, torus or plane. It's shaded by the picture's light and animates like any piece: keyframes (tilt and turn show its sides), paths, trails and spin.
- Models are drawn on the GPU with a depth buffer (parts that cut through each other show right), sorted with the other pieces, and drawn the same on the CPU for exports.
- Projects with models save as `.pigm` version 6 (the [format](docs/project-format.md) is documented); pictures without them save as before.

### The model editor
- **Edit model** (or double-click a model) opens its own view over the picture: turn it with the right button, slide it with the middle one, zoom with the wheel; Front, Side, Top and Perspective (1, 3, 7, 5), and keys to turn and zoom it too (4, 6, 8, 2, + and −).
- **Parts:** add them from the library, move, turn and scale them with a gizmo (W, E, R) or by numbers, snapping to the grid and to each other; duplicate, rename and delete them; colour them; mirror them across the model's middle; ink round the model.
- **Outlines:** extrude an outline (with a bevel) or spin a half-outline, clicked out in the view or taken from a shape on a shapes layer, with its settings changeable later.
- **Moving parts:** a part's own pivot, keyframes and Spin forever (a propeller), with rows under the model in the timeline.
- **Polygon editing** (Tab): points, edges and faces (Alt+1, 2, 3); click, Shift, box, loop (Alt+click), select all and X-ray (Alt+Z); the gizmo, numbers and arrow keys move them. Extrude, inset, bevel, loop cut, knife, merge, split, fill, delete, flip and triangulate, each with a key, applied at once and adjustable after. **Mirror edits** works on both halves together. Faces can have colours of their own, and **Same colour** selects alike faces.

### Painting models
- **Paint**, **Erase paint** and **Fill faces** (P, Shift+P, Alt+P) paint on the model with any brush, colour 1 or 2, projected from the view onto the faces you see and across their edges; with faces selected, paint stays on them.
- Each part has its own texture (256 to 4096 px), laid out automatically and kept, with its paint, through edits. Paint lies over the faces' colours.
- **Flat texture** (U) splits the editor: the texture flat on the left, the model on the right, painting either one.

### Other apps
- **File → Import 3D model…** (or drop a file on the picture): glTF (`.glb`, `.gltf`) and OBJ (with `.mtl`), with their parts, which part sits on which, colours and pictures; flat triangles come back as polygons. 100 px a metre.
- **File → Export model…**: `.glb`, or `.obj` with its `.mtl` and pictures. Exported glTF passes the Khronos glTF Validator, and opens in Pigmento again exactly as it was.

### AI assistants (43 tools)
- Added **`make_model`** and **`edit_model`**: parts from the library and from outlines, placing, colours, mirroring, face operations, painting and filling, each call one undo step.
- `get_picture_image` shows a model on its own from any side; `open_file` imports a model and `export_image` exports one; `get_picture_info` lists a model's parts. Updated the [tool reference](docs/mcp.md).

### Accessibility and speed
- The editor, its panels and dialogs pass an automated WCAG 2.1 AA check in light, dark and high contrast, and everything in it works by keyboard, including choosing parts and faces (] and [).
- The editor draws a 20,000-triangle model in about 5 ms; ten models at 1080p scrub in under 7 ms a frame and export a 240-frame MP4 in a few seconds.

## [1.4.2] — 2026-11-26

On-demand MCP startup: Pigmento no longer pops open when an AI app starts.

### AI assistants
- Added **Only open Pigmento when an assistant uses it** in Settings → **AI assistants** (on by default).
- When turned on and Pigmento isn't already running, `Pigmento.exe --mcp` answers MCP discovery (`initialize`, `ping`, `tools/list`, `resources/list`) in standby without opening a window, and only opens Pigmento once an assistant actually calls a tool or reads a resource.
- Closing Pigmento mid-session returns the bridge cleanly to standby and reconnects automatically on the next tool call. Turn the setting off to open Pigmento as soon as an AI app connects.

## [1.4.1] — 2026-11-23

Text sizing in pixels or points, and image properties (DPI and paper) for AI assistants.

### Text tool
- The Text tool now defaults to **pixels (`px`)** (24 px, range 1–1000), so font sizes stay consistent regardless of the picture's DPI.
- Added an inline **`px` | `pt`** toggle right next to the Size control in the options bar. Switching units converts the current size using the document's DPI so live text keeps its height, and updates the quick-pick presets (`16 / 24 / 48 / 96` in `px`, `12 / 18 / 24 / 48` in `pt`).
- Changing document DPI (or undoing/redoing it) updates any open live text box immediately.

### AI assistants (41 tools)
- `get_picture_info` now reports the picture's **resolution (`dpi`)** alongside its pixel size (`new_picture` and `open_file` include `dpi` too, and `new_picture` accepts up to 10,000 DPI).
- Added **`set_picture_properties`** to change the picture's resolution (`dpi`) and/or `paper` colour (`#rrggbb`, `#rrggbbaa`, or `none`) as a single undo step without resizing pixels.
- `add_text` now defaults to **`px`** and accepts an optional `unit` (`px` or `pt`).
- Updated the [tool reference](docs/mcp.md).

## [1.4.0] — 2026-11-22

Pigmento for AI assistants: an assistant can use Pigmento the way you do, through the Model Context Protocol (MCP), while you watch.

### Connecting
- Any MCP client can connect: Claude Desktop, Claude Code, VS Code, Cursor and others. It runs `Pigmento.exe --mcp`, which reaches the Pigmento you have open, or starts it. Several assistants can be connected at once.
- Settings → **AI assistants** shows what to add to each client, with a Copy button. A **local HTTP address** for clients that connect by URL can be turned on. It answers only on this PC, only with the key in its address, and never to web pages.

### What assistants may do
- Each kind of thing has its own setting: **Allowed**, **Ask each time** or **Not allowed**. The kinds are looking at pictures, drawing and editing, opening, saving and exporting files (anywhere or in one folder), new, closing and switching pictures, and changing Pigmento's settings. All are allowed at first.
- An assistant can never change the AI assistants settings. **Ask each time** asks in Pigmento's own dialog.
- It never replaces unsaved work or an existing file unless it says so.

### Watching
- The title bar shows who is connected. **Assistant activity** lists what they did and why anything was refused. **Stop AI assistants** (Ctrl+Shift+Q) stops them all until you let them go on.
- Strokes, lines and paths are drawn at a pace you can follow, shapes grow as if dragged, and text is typed out. You can make it instant instead.
- Each change is one undo step named "Assistant: …". Your tool, brush settings and colours stay as you left them, and the timeline goes to the frame an assistant works on.

### What they can do (40 tools)
- **Look:** picture info, and PNGs of the picture, a layer, a region or an animation frame. Also lists of the tools, brushes, shapes, effects and actions there are, and Pigmento's settings.
- **Pictures and files:** new, open, save, save as, export, close and switch windows.
- **Layers and selections:** add, delete, move, group and set layers; select by rectangle, ellipse, polygon, magic wand, colour range, all, none and invert, and feather, grow, shrink or border; move, scale, rotate and flip pixels.
- **Painting:** colours, fill, brush strokes with any brush and pressure, the eraser, lines with arrowheads, any library shape, curved paths, and text.
- **The image and effects:** resize, crop, canvas size, rotate and flip; any adjustment or filter with its settings; any action by name; and settings.
- **Animation:**
  - Pieces from a selection, a layer, an image or a 3D box, with keyframes for every value, easing and curves.
  - Loops, following, hinges, paths and facing the way they go, trails, Draw on and Erase behind, and spin.
  - Frame-by-frame drawings, the timeline, the camera and the light, and GIF and MP4 export.
- The [tool reference](docs/mcp.md) describes every tool.

## [1.3.1] — 2026-11-22

Drawings on pieces: a piece can change from drawing to drawing while it moves or stays put.

### Drawings on pieces
- A piece can be drawn frame by frame, so it changes while it moves or stays put. With **Paint on piece** on, **New drawing**, **Copy drawing**, **Clear drawing**, **Delete drawing** and **Loop drawings** act on the piece, and painting paints the drawing showing.
- Its drawings have a row of their own in the timeline, with onion skin of them as you paint.
- **Animate selection** and **Piece from layer** on a layer drawn frame by frame keep every drawing, with its timing and loop.
- Projects with drawings on pieces are saved as `.pigm` version 5; others are saved as before.

## [1.3.0] — 2026-11-22

Paths, trails and loops: things that travel leave marks, and short cycles repeat by themselves.

### Along a path
- A piece can **follow a path** drawn on a shape layer (any outline: a pen path, a curve, a rectangle or ellipse). Its keyed **progress** places it by distance along the path, and closed paths can go round more than once. Edit the path and the motion follows; delete it and the motion stays, baked into keyframes.
- **Face its way** turns a piece to point where it's heading, smoothly round corners, with an angle for art drawn pointing another way.
- **Motion path to shape** turns a piece's keyframed motion path into a path you can style, trim or reshape, which the piece then follows.

### Drawing on and erasing behind
- A shape's outline can be **trimmed** to show only from its Start to its End, with an Offset that slides both, keyed on the timeline with a row of its own. Dashes stay put and arrowheads sit at the ends that show.
- **Draw on…** and **Erase behind…** key it for you, and a path a piece follows can tie its start or end to the piece, so it's erased right behind a rocket or drawn up to it, like a burning fuse.

### Trails
- Up to four **trails** a piece, from an emitter point on it: **Puffs** stamped with any brush tip (rate by time and by distance, lifetime, size, growth, drift, spread, fade and colours over life, stretched into speed lines if you like), or an **Echo** of fading copies.
- Presets: **Rocket smoke**, **Comet tail**, **Sparkles**, **Speed lines** and **Echo**. Emission is keyed, so smoke can start at ignition and stop at burn-out.
- Trails are worked out from the timeline, so scrubbing, playback and exports always show the same smoke. Drawn on the GPU, with the same picture in exports and flattening; in 3D, puffs shrink with distance.

### Loops and spinning
- **Loop drawings:** a frame-by-frame layer's drawings repeat as a **Cycle** or **Back and forth** for the whole timeline, so cloth drawn twice flaps for as long as it plays. Paint on a repeat and that drawing changes everywhere.
- **Loop keyframes:** after its last keyframe, a piece's moves start again (**Loop**) or play there and back (**Back and forth**), its trails' emission too.
- **Spin forever:** a speed in turns a second for spin, and tilt and turn in 3D, with keys of its own in a timeline row of its own, so a turbine can start up and slow down without keying its position. **Fit to the timeline** makes it turn a whole number of times, so a looping GIF runs on without a jump.

### Files
- Projects keep all of this in `.pigm` version 4. A picture that uses none of it is still saved as version 3, 2 or 1, so Pigmento 1.2 opens it.

### Not in this release
- Physics (gravity, bouncing, collisions), emitters that aren't on a piece, wind, motion blur, and trails on frame-by-frame drawings.

## [1.2.0] — 2026-11-20

Pieces in 3D: sheets you tilt and turn, hinge into boxes and film with a moving camera.

### Pieces anywhere
- **Piece from layer** turns a whole layer into a piece, **Place image…** brings in a picture file as one (bigger than the canvas if you like), and **Paste as piece** pastes the clipboard as one.
- Pieces can sit outside the canvas and move in over time. View → **Pieces outside the canvas** shows them faded around it, where you can grab them, and Fit to window takes them in.
- **Repeat** tiles copies of a piece across, down or both ways, and **Scroll** slides them along. The loop button makes a background that scrolls round seamlessly.
- **Paint on piece:** the painting tools and Fill paint the selected piece's own pixels, under the pointer, however it's scaled or turned.

### Pieces in 3D
- The **Perspective plane** tool (M) treats a piece as a sheet of paper in 3D: push it back, tilt it, turn it like a door and spin it, all keyed on the timeline.
- A camera with a **vanishing point** you drag and a **Perspective** strength, with a perspective grid to draw to.
- **Shading** by a light you place, and a choice of what shows on a piece's back.
- Drawn on the GPU, with the same picture in exports, flattening and the colour picker.

### Hinges, groups and boxes
- Drag a piece's edge onto another's and they **hinge** there. Fold the hinge with its handle, the **Fold** field or the arrow keys, and **Unhinge** to let go.
- A piece can **follow** another, and hinged pieces form a **group** that moves, tilts and turns as one, about its middle with **Centre pivot**. Alt changes just one piece.
- **Box…** makes six blank faces folded into a box, ready to paint.
- Hinges show no line at any angle, on screen or in exports.

### Camera moves
- A **Camera** row on the timeline keys pans and pushes. Near pieces slide past faster than far ones, while the layers stay put.
- The timeline shows a group's pieces indented under it.

### Files
- Projects keep all of this in `.pigm` version 3. A picture that uses none of it is still saved as version 2 (or 1), so Pigmento 1.1 opens it.

## [1.1.1] — 2026-11-17

A calligraphy nib you can turn, and installers built on GitHub.

### Brushes
- The Calligraphy brush shows its flat nib as a line under the pointer instead of a circle, and a new **Nib angle** option turns the nib. It now leans like "/" by default, the way a broad-edge pen is held, so strokes going up to the right are hairlines.

### Installing
- The installer is now called `Pigmento-Setup-<version>.exe`. Without spaces in the name, the file on the Releases page matches its line in the checksum file (GitHub turned the spaces into dots).
- Releases are built on GitHub from the tagged source (`.github/workflows/release.yml`), ready to be code-signed through SignPath Foundation's free programme for open-source projects.

## [1.1.0] — 2026-11-16

Animation, and Pigmento is now open source.

### Keyframe animation
- Animate selection lifts part of a layer off as a piece (or animates a copy). The Animate tool moves, scales, stretches, skews and turns it, and every change sets a keyframe at the frame shown.
- Keyframes interpolate position, size, rotation (more than one turn if you like), skew and opacity, with five easings.
- Curved motion paths you bend on the canvas, and a pivot you can move without moving the piece.
- Pieces follow resizes, crops, flips and turns, and are kept by layer duplicates and merges.

### Frame-by-frame drawing
- New drawing, Copy drawing, Clear drawing and Delete drawing on any pixel layer. Every tool paints on the frame shown, and undo goes back to the frame it changed.
- Onion skin shows the drawings before and after, on screen only.

### Timeline and playback
- A timeline with a frame ruler, a row per layer and piece, keyframes to drag in time (with a frame label, and the timeline growing past its end), drawings to hold longer or shorter, and menus for easing, copying and deleting.
- Playback at the picture's frame rate, looping, once, or back and forth, with keys for frames and keyframes.

### Export and files
- Export animation as an animated GIF or an MP4 video (H.264), with a frame range, size, progress and Stop.
- Projects (`.pigm` version 2) keep the animation. Pictures without animation are still saved as version 1.

### Open source and installing
- Pigmento is free and open-source software under the MIT licence.
- The full text of every third-party licence ships with the app and shows in Help → About.
- When Pigmento is already installed, the installer asks first whether to update it, reinstall the same version or replace a newer version with an older one, instead of quietly installing over it. No changes nothing, settings are kept either way, and silent installs (`/S`) don't ask.
- The packaged app is hardened: it can't be run as plain Node.js, and it only loads its own code, checked against a hash in the exe.
- `npm run dist` also writes SHA-256 checksums for the files to publish.

### Also
- The interface size goes up to 200 %, and a single shape can be exported as a shape pack.
- F6 carries on from the last region if the focus falls back to the page.

## [1.0.0] — 2026-11-15

The first release.

### Painting and Paint parity
- The classic Paint layout: a ribbon (Home, Image, View), an options bar, a status bar, rulers, gridlines, pixel grid, side panels (Navigator, History) and canvas resize handles.
- Pencil, brush with pen pressure, eraser, flood fill with tolerance, colour picker, magnifier and text.
- Line, curve, rectangle, rounded rectangle, ellipse and polygon.
- Two colours, a palette, an Edit colours dialog (HSV, RGB, hex, alpha), recent and custom colours.
- Open and save PNG, JPEG, WebP, BMP and GIF; print; set as desktop background; recent files and the taskbar jump list; drag and drop; the clipboard; autosave and crash recovery.
- Themes: Pigmento, GitHub, VS Code, Claude, Pierre and High contrast, each light and dark or following Windows, with the Windows accent colour.

### Layers, selections and shapes
- Layers with groups, 15 blend modes, opacity, locking, merging and flattening.
- `.pigm` projects keep layers, shape layers, saved selections and guides.
- Selections: rectangle, ellipse, free-form, polygon, magic wand and colour range. They can be combined, modified, saved and loaded, made transparent, and free-transformed (including skew and perspective).
- Guides, snapping and smart alignment guides.
- Shape layers keep shapes editable: move, resize, rotate, recolour, align, distribute, group and arrange them.
- More than 150 built-in shapes with sliders, plus fills (solid, gradient, pattern, image) and outlines (dashes, caps, joins, arrowheads).
- A pen for paths, My shapes, shape packs, SVG import and SVG export.
- Gradient tool and pattern fills; palette files (`.json`, `.gpl`, `.ase`).

### Brushes and effects
- A brush engine with dynamics (pressure, tilt, speed, random) and response curves, a stabiliser, symmetry and Shift for straight lines.
- 50 built-in brushes, a brush library with favourites, and the eraser using any brush.
- Retouch tools: smudge, blur, sharpen, clone stamp, dodge and burn.
- The Brush Designer and My brushes; brush packs (`.pigmbrush`).
- Stroke the selection outline, or a path, with any brush.
- 11 adjustments and 11 filters, run in background workers with a live preview, progress and cancel.
- Turning the view, and a reference image.
- A performance overlay (Ctrl+Alt+Shift+P) and measured performance budgets.

### Polish, accessibility and packaging
- Settings: interface size, Simple or Full mode, and customisable keyboard shortcuts (including the mouse's side buttons).
- Simple mode keeps the Paint essentials; Full shows everything.
- A first-run welcome tour; Help with the user guide, keyboard shortcuts and About with every licence.
- Keyboard navigation everywhere: F6 moves between regions, there are focus rings, and the arrow keys move around the picture.
- An automated WCAG 2.1 AA check in light, dark and high-contrast themes.
- Friendly error handling: an error screen with save and reload, recovery after a crash, an error log, and a memory check before huge pictures.
- 100-megapixel pictures open in about two seconds.
- An NSIS installer (per user) and a portable `.exe`, with the `.pigm` file association and "Open with" for images.
