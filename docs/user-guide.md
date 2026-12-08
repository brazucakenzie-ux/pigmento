# Pigmento user guide

Pigmento is a painting app for Windows 11 with the classic Paint layout, plus layers, shapes, brushes, effects and animation when you want them. This guide follows the window from top to bottom. Press F1 at any time for the full list of keyboard shortcuts.

## Installing

- **The installer** (`Pigmento-Setup-<version>.exe`) installs Pigmento for your account only. It adds Start menu and desktop shortcuts, opens `.pigm` projects with a double-click, and adds Pigmento to "Open with" for PNG, JPEG, BMP, GIF and WebP without changing your usual image viewer. Uninstall it from Windows Settings → Apps.
- **Updating:** run the new installer. If Pigmento is already installed, it asks first: update it, reinstall the same version, or go back to an older version. Choose **No** to leave things as they are. Your settings, brushes, shapes and palettes are kept.
- **The portable version** (`Pigmento-<version>-portable.exe`) runs without installing.

## Getting started

The window has five parts:

- **The ribbon** at the top holds the tools and commands, grouped into tabs: Home, Shapes, Brushes, Effects, Animate, Image and View. The File menu is at its left, Help at its right.
- **The options bar** under the ribbon shows the settings of the tool you're using, such as its size, opacity or brush.
- **The canvas** in the middle is your picture.
- **The side panel** on the right has the Navigator, Layers and History. View → Side panel shows or hides it.
- **The status bar** at the bottom shows the pointer position, the selection size, the picture size and the zoom.

Everything works from the keyboard: F6 and Shift+F6 move between these parts, Tab moves within one, and with the picture focused the arrow keys move around it (Shift moves further).

The first time Pigmento starts, a short tour points these out. Help → Welcome tour shows it again.

### Simple and Full mode

The button beside the ribbon tabs switches between two modes:

- **Simple** keeps the Paint essentials: the Home, Image and View tabs, no Layers panel or timeline, and fewer tool options.
- **Full** shows everything.

Switching never changes your picture or your settings, so you can move between them at any time.

## Files

- **New** (Ctrl+N) starts a picture at the size you choose. **New window** (Ctrl+Shift+N) opens another Pigmento window.
- **Open** (Ctrl+O) reads PNG, JPEG, WebP, BMP and GIF images and Pigmento projects (`.pigm`). You can also drag a file onto the window, or choose Pigmento in Windows' "Open with".
- **Save** (Ctrl+S) and **Save as** (Ctrl+Shift+S) write the picture in the format you pick. Only a `.pigm` project keeps layers, shape layers, saved selections and guides. The image formats save the picture merged into one; Pigmento tells you when that happens, and the picture you have open keeps its layers.
- **Export** saves a copy (for example one layer, or at 2×) without changing which file you're working on.
- **Recent** lists the files you opened lately. The Windows taskbar's jump list shows them too.
- **Print** (Ctrl+P), **Set as desktop background** (fill, fit, stretch, tile or centre) and **Image properties** (Ctrl+E) are in the File menu as well.

### Autosave and recovery

Pigmento saves a recovery copy of your work in the background. If it closes without saving, it offers to bring your work back the next time it starts.

## Painting

These tools are in Home → Tools. Hover over a tool to see what it does and its key.

| Tool | Key | What it does |
|---|---|---|
| Pencil | P | Hard one-pixel lines (pixel art) |
| Brush | B | Soft or textured strokes with any brush; see Brushes below |
| Eraser | E | Rubs pixels out to transparency (the paper shows through) |
| Fill | F | Fills an area of similar colour, with a tolerance; can also fill with a pattern |
| Gradient | G | Linear, radial, angular or diamond blends between colours |
| Colour picker | I | Takes a colour from the picture |
| Magnifier | Z | Click to zoom in, right-click to zoom out, drag to zoom to an area |
| Text | T | Type in any installed font, sized in pixels (px) or points (pt), with bold, italic, underline, strikethrough and alignment |

The left mouse button paints with colour 1 and the right button with colour 2. Hold Shift while painting to draw a straight line. **[** and **]** change the tool's size, and so do the mouse's back and forward side buttons.

## Colours

The Colours group in the Home tab shows colour 1 and colour 2, two rows of Pigmento's colours, and a row of your own custom colours.

- Click a swatch to set colour 1, right-click Pigmento's colours to set colour 2.
- **X** swaps the two colours, and **D** puts them back to black and white.
- **Edit colours** opens a colour picker with HSV, RGB, hex and alpha, and remembers your recent colours. **Add to custom colours** keeps the colour.

### Custom colours and palettes

Your custom colours are kept in **palettes**, up to 256 colours each; "My colours" is the first. They're the same for every picture.

- **+**, or an empty slot in the ribbon's custom row, adds colour 1 at the start; a colour the palette has already moves there.
- Click a custom colour for colour 1. Right-click it (or press the menu key or Shift+F10) for **Use as colour 2**, **Move to start** and **Remove**.
- Drag a custom colour to put it elsewhere. With the keyboard: Enter for colour 1, Shift+Enter for colour 2, Delete removes it, and Ctrl+arrow keys move it.
- The ribbon shows the first 11 colours of the palette in use; the button after them shows all of it, with the palette's menu.
- The **Colours** panel (in the side panel; View → Colours shows or hides it) shows Pigmento's colours, the palette in use and your recent colours, with Small, Medium or Large swatches.
- The palette's **…** menu: **New**, **Rename**, **Duplicate** and **Delete** palettes; **Import palette** adds a `.json`, GIMP `.gpl` or Adobe `.ase` file as a new palette, and **Export palette** saves the palette in use as `.json`; **Use for the top rows** puts the palette in place of Pigmento's colours, and **Use Pigmento's palette** brings them back.

## Selections

The Select button in Home holds the selection tools and commands: Select (rectangle), Ellipse select, Free-form select, Polygon select, Magic wand and Colour range.

- **Ctrl+A** selects everything, **Ctrl+D** deselects and **Ctrl+Shift+A** inverts the selection.
- Hold Shift to add to a selection, Alt to take away from it, or both to keep only the overlap.
- Drag inside a selection to move its pixels; the arrow keys nudge it (Shift for 10 px).
- **Right-click** the picture with a selection tool for a menu like Paint's: Cut, Copy, Paste, Copy image, Crop, Select all, Invert selection, Deselect, Delete selection, Rotate, Flip, Resize and Invert colours. They act on the selection, or on the whole picture when nothing is selected; the ones that need a selection are greyed out until there is one. The menu key or **Shift+F10** opens it at the selection, from the keyboard, with any tool. (Other tools keep the right button for colour 2.)
- **Free transform** (Ctrl+T) scales, rotates, skews and distorts the selection, or the whole layer when nothing is selected. Enter applies the change and Esc cancels it.
- **Modify selection** feathers (Ctrl+Alt+D), grows, shrinks or turns it into a border.
- **Save selection** and **Load selection** keep selections inside the project.
- **Transparent selection** leaves colour 2 behind when you move pixels.
- **Make pattern from selection** turns the selected pixels into a fill pattern.
- **Crop** (Ctrl+Shift+X) crops the picture to the selection.

## Shapes

Home → Shapes has Line, Curve, Rectangle, Rounded rectangle, Ellipse and Polygon. The **Shapes** tab adds more than 150 shapes with search and favourites; most have sliders, for example a star's points.

- The options bar chooses outline, fill or both, and the line width, dashes, caps, joins and arrowheads. Fills can be solid, a gradient, a pattern or an image.
- **Draw as: Shape layer** keeps shapes editable: use the Move tool (V) to select, move, resize, rotate or recolour them later. **Pixels** paints them straight into the layer.
- The **Pen** (N) draws your own paths: click for corners, drag for curves.
- **Trim** (in the Move tool's options, with shapes selected) shows only part of a shape's outline: from **Start** to **End**, as percentages of its length, slid along by **Offset**. Offset goes round and round a closed shape. Only the outline is trimmed: the fill stays whole. Dashes and dots stay where they are as the ends move, and arrowheads sit at the ends that show.
- **Save as my shape** keeps a shape in My shapes, which you can rename, duplicate or delete.
- **Shape packs** (`.pigmshapes`) share My shapes, or a single shape, between PCs, and **Import SVG** brings in a drawing's shapes as editable paths.

## Layers

Full mode's Layers panel stacks your picture in layers.

- Add a layer (Ctrl+Shift+L), duplicate it (Ctrl+J), merge it down (Ctrl+Shift+E), group layers (Ctrl+Alt+G) and drag layers to reorder them.
- Each layer has its own visibility, lock, opacity and blend mode (15 modes), and so does each group.
- Shape layers hold editable shapes; **Rasterise** turns one into pixels.
- **Flatten** merges everything into one layer.

## Brushes

The Brush tool works with any of 50 brushes: pencils, paints, airbrushes, chalk, charcoal, crayon, textured, artistic, pixel and erasers. Choose one from the options bar, the Home tab's Brush menu or the **Brushes** tab, and star the ones you use most.

- **Smoothing** steadies a shaky hand: the brush follows the pointer on a string.
- **Symmetry** mirrors strokes left–right, top–bottom, both ways, or radially. Drag its centre to move it.
- **Pen pressure** can change the size, opacity and more, depending on the brush. A mouse always paints at full pressure.
- **Nib angle** (Calligraphy): the flat nib draws thin lines along it and thick lines across it. The pointer shows the nib as a line, and Nib angle in the options bar turns it (45° leans like "/").
- **Retouch** (in Home → Tools) holds the tools that change the picture where you paint: see [Retouching](#retouching).
- **Stroke selection outline** and **Stroke path with brush** (Brushes tab) paint along an outline with the current brush. "Taper the ends" makes the stroke thin out like a pen.

### Making your own brushes

**New brush** in the Brushes tab opens the Brush Designer:

- **Tip:** a built-in tip, the selection, an imported PNG, or a tip you draw yourself.
- **Stroke:** spacing, scatter and random variation.
- **Grain:** a paper texture with its scale, depth and blend.
- **Dynamics:** a pen input and a response curve for any setting.
- **Paint:** opacity, flow, wet mix and airbrush.

The sample stroke at the top shows every change. Your brushes are kept in My brushes, and brush packs (`.pigmbrush`) share them between PCs.

### Retouching

**Retouch** (Home → Tools) holds the tools that change what's already there rather than laying new paint. They work with any brush (the soft round one when Pigmento is new), its size, symmetry and stabiliser, and each stroke is one undo step.

- **Strength** says how far one stroke goes, as opacity does for paint: going over the same place again in one stroke doesn't take it further, and a new stroke does. Pen pressure works through the brush; with the soft round brush, the effect builds up faster the harder you press.
- **Sample all layers** reads the picture as you see it and writes to the active layer, so you can retouch on an empty layer of its own and leave the picture as it was.
- **Smudge** (K) drags colours along like a finger in wet paint, picking up what it passes over as it goes. Strength is how far they're dragged; at 100 % the first colours go all the way. With **Finger painting**, each stroke starts with colour 1 on the brush.
- **Blur** (K) softens the picture, more widely with a bigger brush.
- **Sharpen** (K) makes edges crisper, on lightness only, so it adds no coloured fringes or halos. **Threshold** leaves differences smaller than it alone, so smooth areas and noise stay as they are.
- **Dodge and burn** (H) lightens (Dodge) or darkens (Burn) the shadows, midtones or highlights, keeping colours rich instead of washing them out or muddying them. **Protect tones**, on when Pigmento is new, keeps them off pure white and black.
- **Sponge** (H) makes colours richer (Saturate) or greyer (Desaturate), keeping their hue and lightness.
- **Clone stamp** (J) copies one part of the picture onto another: Alt+click where to copy from, then paint.
- **Liquify** (Ctrl+Shift+W) pushes the picture around like wet paint. Picking it starts liquifying the active layer; drag to **Push** pixels along, **Twirl** them round (Alt turns the other way), **Pinch** them in, **Bloat** them out, or **Restore** them as they were. Twirl, Pinch, Bloat and Restore keep working while you hold still. Pixels stay sharp however much you push them about. Nothing changes until **Apply** (Enter), which makes it one undo step; **Cancel** (Esc) drops it, and Ctrl+Z takes back the last stroke (Ctrl+Y puts it back). With a selection, only the selection changes.

## Effects

The **Effects** tab has the adjustments and filters:

- **Tone:** Brightness and contrast, Levels, Curves, Posterise and Threshold.
- **Colour:** Hue and saturation (with Colourise), Colour balance, Greyscale, Sepia and Invert.
- **Blur and detail:** Gaussian blur, Motion blur, Sharpen and Add noise.
- **Stylise:** Pixelate, Emboss and Find edges.
- **Light and edges:** Vignette, Drop shadow, Outer glow and Outline.

Each opens a panel beside the picture. The picture shows a live preview while you change the settings, and Apply makes the change as one undo step. If something is selected, only the selection changes. Big pictures are processed in the background with a progress bar, and Stop cancels.

## Animation

The **Animate** tab makes things move. There are two ways to animate, and you can use both in one picture:

- **Pieces with keyframes:** cut part of a layer out and tell Pigmento where it should be at certain frames. Pigmento works out every frame in between.
- **Frame by frame:** draw each frame yourself, like a flipbook.

### The timeline

The timeline (Animate → Timeline, or View → Timeline) sits under the picture:

- **The ruler** at the top: click or drag it to go to a frame. With it focused, the arrow keys, Home and End move through the frames.
- **Below the ruler:** the **Camera** row, then a row for each pixel layer with the pieces on that layer just under it. A group's pieces are indented under the group.
- **Playback:** Play (Ctrl+Space), the frame you're on, the length in frames, the frame rate (frames a second), and the playback mode: Loop, Once, or Back and forth.
- **Frame keys:** , and . step back and forward a frame; Shift+, and Shift+. jump to the previous and next keyframe.

Drag the top edge of the timeline to make it taller. It remembers its height.

### Moving pieces with keyframes

1. Select part of a layer (any selection tool) and choose **Animate selection**. The pixels become a *piece*, and the spot they came from becomes see-through. Tick **Leave the original** first to animate a copy instead.
2. Go to another frame and change the piece with the **Animate** tool (A), as below.
3. Each change sets a **keyframe** at that frame (a diamond on the piece's row in the timeline). Between keyframes, Pigmento moves the piece smoothly.

With the Animate tool:

- **Move:** drag the piece.
- **Resize:** drag a box handle to make it bigger, smaller, wider or taller. Shift keeps its proportions, and Alt scales it from its pivot.
- **Skew:** hold Ctrl and drag the top or bottom edge.
- **Turn:** drag the round handle (Shift turns in 15° steps). It can turn more than once.
- **The pivot** (the small target in the middle of a piece) is what it turns and grows around. Drag it anywhere, for example to a shoulder for a swinging arm.

The options bar shows the piece's position, size, angle, skew and **opacity** at the frame you're on. Type a value to set it there; lower the opacity to fade the piece in or out. **Easing** says how it gets to the next keyframe: Even, Ease in, Ease out, Ease in and out, or Hold (it waits, then jumps).

More things you can do:

- **Change the timing:** drag a keyframe's diamond along its row. A label shows the frame it will land on, and dragging past the end makes the timeline longer. Alt+arrow keys move a selected diamond one frame at a time.
- **Keyframe menu:** right-click a diamond for its easing, Copy, Paste and Delete.
- **Motion path:** shows as a dotted line with a dot at each keyframe. Drag a dot to move that keyframe.
- **Curves:** Alt-drag a dot to bend the path there, then drag its handles to shape the curve. Double-click a dot, or use **Straighten**, to make it straight again.
- **Loop:** in the options bar, a piece's moves repeat after its last keyframe, for the whole timeline: **Loop** starts them again from the first keyframe, and **Back and forth** plays them there and back. Key a sign at −20° on the first frame and 20° a few frames later, choose Back and forth, and it swings for ever. For a seamless Loop, make the last keyframe like the first. Everything keyed repeats with it, and the repeats of its keyframes show faded in the timeline.
- **Spin forever:** the **Spin** button in the options bar turns a piece about its pivot on and on, at a speed in turns a second (negative goes the other way), on top of its keyframes. In the Perspective plane tool it also has **Tilt** and **Turn**, so a coin can flip or a sign revolve. Spin a group and everything in it goes round, like a wind turbine's blades. The speed has keys of its own, in a row under the piece in the timeline, so a turbine can start up or slow down without keying its position, and the turn never jumps when the speed changes. **Fit to the timeline** makes the speed a touch faster or slower so the piece turns a whole number of times over the timeline, and a looping GIF runs on without a jump. **Stop spinning** puts the piece back as its keyframes have it.
- **Rename, duplicate or delete a piece:** double-click its name in the timeline to rename it, or right-click the name for its menu.

### Following a path

A piece can move along a path you draw, such as a rocket's flight or a car on a winding road:

1. Draw the path on a shape layer with the **Pen**, **Line** or **Curve** tool. Any shape works: a rectangle or ellipse makes a closed loop.
2. Select the piece with the Animate or Perspective plane tool. In the options bar, pick the shape under **Path**. If the piece had no progress keyed yet, it goes from the start of the path at its first keyframe to the end at its last one, or at the end of the timeline if it had only one.
3. **Along** (in place of X and Y) says how far along the path the piece is, from 0 % at the start to 100 % at the end. Key it as you would any value, with any easing. The piece moves at an even speed for an even change, however the path bends. On a closed path, go past 100 % to go round again: 250 % ends half way round the third time.

Dragging the piece slides it along its path (Shift: in steps of 10 %), and the arrow keys move it 1 % on or back (Shift: 10 %). Its keyframes' dots sit on the path; drag one to change where that keyframe is. Turning, resizing and the rest work as usual; the piece's pivot is the point that rides the path.

Edit the path at any time (move its points, reshape it) and the piece follows the new one. Set **Path** to **None**, or delete the path, and the piece keeps moving exactly as it did, as ordinary keyframes (one on each frame). A piece that follows another piece can't follow a path too, but the top of its tree can: hinge pieces onto one that follows a path, and the whole tree goes along it.

### Drawing a line on, or erasing it behind

A shape's **Trim** (see Shapes) can change over the timeline, so a route draws itself across a map or a fuse burns down. With the shape selected (Move tool), press the key button beside Trim to key it at the frame shown; after that, changing Start, End or Offset keys it at whatever frame you're on, with the usual easings. The shape gets a row under its layer in the timeline, where its diamonds are dragged, retimed and deleted like a piece's.

**Draw on…** keys the outline growing from nothing to all of it between two frames (from the frame shown to the end, unless you change them), and **Erase behind…** keys it being taken away from its start. Keyframes of the trim in between are replaced; one undo step either way.

When a piece follows the path, **Tie** (in the same Trim options) ties an end of the line to it instead: **Erase behind** the piece (a fuse burning down, a dotted trail vanishing as the rocket passes) or **Draw up to** it (a route drawn as the car drives). **Gap** sets how far behind the piece the line stops, in pixels along the path; negative puts it ahead. The line keeps up with the piece however its progress is keyed.

Already animated a piece with keyframes? **Motion path to shape** (the pen button in the options bar, or on the Animate tab) turns its motion path, bends and all, into a path on a new shape layer just under the piece's layer, and the piece then follows it with the same timing. Style the path like any shape, or reshape it with the Pen tool, and the motion changes with it. A piece's stops become single points it waits at, and a motion path that ends where it started becomes a closed loop. It's one undo step.

### Facing the way it goes

Tick **Face its way** in the options bar and the piece turns to point where it's heading, along a path or along its own motion path. It turns smoothly through sharp corners. When it stops, it keeps facing the way it was going, and before it sets off it already faces the way it will go. **Art points** says which way your drawing points as drawn: 0° if the rocket points right, −90° if it points up, 90° if down, 180° if left. The piece's own angle (or spin) is added on top, so you can still key a wobble or a lean. A flipped piece still points its way, and so does one in a picture you flip or turn. Like a path, facing is only for a piece that follows no other piece (or the group at the top of its tree).

### Trails

A piece can leave things behind as it moves: smoke from a rocket, a comet's tail, sparks, speed lines, or fading copies of itself. With the piece selected (Animate or Perspective plane tool), open **Trail** in the options bar and **Add a trail**. A piece can have up to four, listed at the top; the arrows put one over another, and the bin removes it.

- **Preset** makes the picked trail over as **Rocket smoke**, **Comet tail**, **Sparkles**, **Speed lines** or **Echo**, keeping where it comes from and its keyed emission.
- **Puffs** are stamps of a **Brush tip** (any brush, your own included). **Rate** gives off so many a second, moving or not, and **Every** gives one each time the piece travels that far, so a fast piece leaves no gaps. Each puff lives for its **Lifetime**, starts at its **Size** and **Grows to** a share of it, **Drift**s the way **Direction** says (−90° is up, like rising smoke), scatters by up to its **Spread**, fades by its **Fade**, and goes through the **Colours over life** (two to four; pick one to change it). **Stretch along the motion** turns puffs into streaks for speed lines.
- An **Echo** is fading copies of the piece itself: so many **Copies**, so many frames **Apart**.
- **In front of the piece** draws the trail over it instead of behind. **Shuffle** gives a different scatter of puffs; the same one comes back every time it plays.
- **Emission** keys how much it gives off at the frame shown: set it to 0 % at the start and 100 % at the frame the engine lights, and the smoke starts at ignition; key it back to 0 for burn-out. With no keys it's always on, and smoke is already there on the first frame, so a chimney on a piece that doesn't move just smokes.
- The trail comes out of a small ring on the piece: drag the ring to the nozzle, or set **Emitter X** and **Emitter Y** in the popover (in the piece's own pixels from its top-left corner; the arrow keys step them). It moves and turns with the piece.

Trails are worked out from the timeline, so a frame always looks the same whether you play to it, jump to it or export it.

### More ways to make a piece

- **Piece from layer** turns a whole pixel layer into a piece.
- **Place image…** brings in a picture file as a piece, in the middle of the canvas. It can be bigger than the canvas.
- **Paste as piece** pastes the picture on the clipboard as a piece.

Pieces can sit partly or wholly outside the canvas, so they can scroll in over time. View → **Pieces outside the canvas** shows the parts beyond the canvas faded around it, where you can see and grab them; **Fit to window** then takes them in. Only what's on the canvas is in the picture.

### Repeating and scrolling

**Repeat** in the options bar tiles copies of a piece on: Across, Down or Both ways, out to the edges (and to the horizon in 3D). **Scroll X** and **Scroll Y** slide the tiles along; key them for a scrolling background. The **loop** button beside them slides exactly one tile over the timeline, so the end leads straight back into the start.

### Painting on a piece

Tick **Paint on piece** in a painting tool's options (or press the brush on a piece's row in the timeline). The painting tools and Fill then paint the selected piece's own pixels instead of the layer. The paint lands under the pointer even when the piece is scaled, turned or tilted in 3D, and stays on the piece as it moves. Each stroke is one undo step.

### Pieces in 3D

The **Perspective plane** tool (M, or Animate → 3D → Plane) treats a piece as a sheet of paper in 3D:

- **Move:** drag the piece. Ctrl-drag up pushes it further away, and down pulls it closer.
- **Tilt:** drag the top or bottom handle, to lean the top back or forward.
- **Turn:** drag a side handle, to swing it like a door.
- **Spin:** drag the round handle.
- **Resize:** drag a corner (Shift keeps the proportions).
- **Pivot:** drag it to change what the piece turns about.
- Shift snaps tilt and turn to 15° steps.

The options bar has the piece's **Depth**, **Tilt**, **Turn** and **Spin**, all keyed like everything else, so a piece can fall over or spin in 3D. It also has:

- **Shade:** how much the light darkens the piece as it turns away from it.
- **Back:** what shows when the piece is turned round. Mirrored shows its pixels the other way round, like paper; Hidden shows nothing.

### The camera and the light

- **Vanishing point:** the camera looks at the picture from its vanishing point. It's the round handle on the horizon in the Perspective plane tool; drag it.
- **Perspective** (Animate → 3D) sets how strong the perspective is: low looks flat, high looks close up.
- **Perspective grid** (View) shows lines running to the vanishing point.
- **Light** and **Height** (Animate → 3D) set where the light that shades pieces comes from.
- **Camera moves:** select the **Camera** row in the timeline, then set **Pan X**, **Pan Y** and **Push** in the options bar, or use the arrow keys.
  - They're keyed like a piece's values: the camera slides across, or moves in towards the picture.
  - Near pieces slide past faster than far ones. The layers' own pixels stay put.

### Hinges, groups and boxes

- **Hinge two pieces:** drag a piece so one of its edges lies along an edge of another piece on the same layer. That edge lights up, and letting go hinges the pieces there.
  - Edges of nearly the same length are made equal; otherwise the piece lines up with the nearer end.
  - Hold Alt while you drag to move without snapping.
- **Fold:** a hinged piece folds round its edge. Any of these folds it:
  - drag the round handle on its far edge (Perspective plane tool);
  - type a **Fold** angle (Shift with the arrow keys steps 15°);
  - press Up and Down.

  **Unhinge** lets it go where it is.
- **Follows:** choose another piece in the **Follows** list, and this piece moves with it.
- **Groups:** hinging a piece onto a free one makes a group to carry them both.
  - Dragging any piece of the group moves it all, and the handles round its pivot tilt, turn and spin it.
  - Alt-drag changes just one piece: a hinged piece folds, and one that follows another slides on it.
  - **Centre pivot** makes the group turn about its middle.
- **Box…** (Animate tab) makes six blank faces of the size you choose, hinged and folded into a box in the middle of the picture. Paint them with Paint on piece, and turn the box with the Perspective plane tool.
- Where two faces meet there's never a line, at any angle.

### Drawing frame by frame

On the frame where a new drawing should start, choose **New drawing** (a blank page) or **Copy drawing** (a copy of the one showing, to change a little) in the Animate tab. Each drawing shows until the next one starts.

- **Clear drawing** empties the drawing you're on, and **Delete drawing** removes it.
- In the timeline, each drawing is a block on its layer's row. Drag the start of a block to hold the drawing before it for longer or shorter.
- **Onion skin** shows the drawings before (orange) and after (blue) the one you're drawing, faintly, so you can line them up. Choose how many to show, and how strong, beside its button in the timeline. It's only on screen: it's never saved or exported.
- **Loop drawings** (in the Animate tab, or right-click the layer's row in the timeline) repeats a layer's drawings for the whole timeline: **Cycle** plays them round and round (A B C A B C…), and **Back and forth** plays them there and back (A B C B A B C…). Draw cloth on a line twice, with the waves in different places, and it flaps for as long as the animation lasts. The repeats show faded in the timeline; the small loop handle after the last drawing sets how long that one lasts (drag it, or Tab to it and press Left or Right). The repeats are the same drawings, not copies: paint on any repeat and that drawing changes everywhere it shows. New drawings go in the first cycle.

#### Drawings on a piece

A piece can have drawings too, so it changes as it moves, or as it stays put: a robe's folds in the wind, a sign that flickers, a face that blinks.

- Select the piece and turn on **Paint on piece** (the brush button on its row in the timeline, or the check box in a painting tool's options). **New drawing**, **Copy drawing**, **Clear drawing**, **Delete drawing** and **Loop drawings** in the Animate tab then act on the piece instead of the layer, and the painting tools paint the drawing that's showing.
- For example: draw a red square and lift it with **Animate selection**. Turn on Paint on piece, go to frame 3 and choose **Copy drawing**, then draw a blue line across it. Set **Loop drawings** to **Cycle**, and it switches between the plain square and the one with the line for the whole animation, without moving.
- The piece's drawings get a row of their own under it in the timeline, like a layer's: drag a block's start, drag the loop's end, and right-click for the drawing commands. Clicking the row turns on Paint on piece for that piece.
- **Animate selection** (or **Piece from layer**) on a layer drawn frame by frame lifts the area out of every drawing, so the piece keeps them all, with the same timing and loop.
- Onion skin shows the piece's drawings before and after the one you're painting, where the piece is.
- The piece still moves, turns and loops its keyframes as before; its drawings change on their own timing on top of that.

### Saving and sharing

- **Projects:** a Pigmento project (`.pigm`) keeps the whole animation.
- **Still pictures:** saving as PNG, JPEG or another picture format saves the frame on screen.
- **Export** (in the Animate tab, or File → Export animation): choose which frames, the playback, and the size (50, 100 or 200 %), then **Export…**. A bar shows the progress, and **Stop** cancels.
- **Animated GIF:** plays everywhere, up to 256 colours a frame, and can be see-through.
- **MP4 video:** smaller files in full colour, up to 4096 × 2304 pixels.

## 3D models

A model is a piece made of solid 3D parts: a plane, a spaceship, a house. It's drawn shaded by the picture's light, from whatever side faces the camera, and it animates like any piece: keyframes (tilt and turn show its sides), paths, trails and spin all work. Build it from shapes and outlines, shape it face by face, paint on it, and bring models in from other apps or send yours out.

### Making a model

- **Model…** (Animate tab) makes one from a shape: box, wedge, pyramid, prism, cylinder, cone, sphere, torus or plane. Choose its sizes, sides, colour and ink (an outline round its edges) and **Make**. It goes on the active pixels layer, or a new one.
- **File → Import 3D model…**, or dropping a `.glb`, `.gltf` or `.obj` file on the picture, brings in a model from another app (see [Other apps](#other-apps)).
- Select a model with the Animate tool and its options bar has **Edit model**; double-clicking it does the same.

### The model editor

The editor opens over the picture with the model alone in a view of its own. While it's open, the ribbon has just the **Model** tab, the side panel lists the model's **Parts**, and the options bar shows what's selected. **Done** or Esc goes back to the picture. Every change is an undo step, and they stay in the picture's history.

- **Turn the view:** right-drag (Alt+drag while painting), or 4, 6, 8 and 2 to turn it 15° at a time.
- **Slide and zoom:** middle-drag (or Space+drag) slides it; the wheel, or + and −, zooms.
- **Views:** 1 front, 3 side, 7 top and 5 perspective. Front, side and top are straight on, with no perspective. F fits the selected parts (or the whole model) in the view.
- The grid lies on the ground, or facing you in a straight-on view; moves snap to it.

### Parts

- **Add part** puts a shape from the library in the model. **Duplicate** (Ctrl+D), **Delete** and **Rename** (F2) work on the selected parts. Click a part to select it (Shift adds), or pick it in the Parts panel; ] and [ select the next and previous part, and } and { add them.
- **Move** (W), **Turn** (E) and **Scale** (R) switch the gizmo on the selected part: drag its arrows, rings or boxes. Moves snap to the grid and to other parts' sides (**Snap**); hold Ctrl to drag freely. The options bar has the part's exact numbers, and the arrow keys nudge it a grid step (Shift: five, Ctrl: one pixel).
- **Colour** (options bar) colours the part, **Mirror** shows it again mirrored across the model's middle (wings, both sides at once), and **Ink** draws an outline round the model's edges.
- A part can sit on another and move with it. Its **Pivot** is the point it turns about; key its place at a frame, or give it **Spin** (a propeller), and it gets a row under the model in the timeline.

### Outlines: Extrude and Spin

- **Extrude** makes a part from an outline, as thick as you say: click its corners in the view (Front, Side or Top), and press Enter or click the first corner again. Backspace takes back a corner. **Bevel** cuts its edges.
- **Spin** turns a half-outline round an axis (upright or across), with as many sides and as far round as you choose: a bottle, a vase, a plane's body.
- Either can take the outline of a shape or pen path on a shapes layer instead.
- A part made this way remembers its outline and settings, so you can change its thickness, bevel, sides or angle later.

### Polygons

**Edit polygons** (Tab, with the view focused) edits the selected part's **Points** (Alt+1), **Edges** (Alt+2) or **Faces** (Alt+3). Esc goes back to whole parts.

- **Selecting:** click (Shift adds or takes out), drag on empty space for a box, Alt+click for a loop, Ctrl+A for all. Only what you can see is picked, unless **X-ray** (Alt+Z) is on. ] and [ pick the next and previous one by keyboard.
- **Mirror edits** works on both halves of a part at once: each point, edge or face takes its twin across the part's middle with it.
- **Moving:** the gizmo, the numbers and the arrow keys move, turn and scale what's selected.
- **Operations**, each with its own key: **Extrude** (Ctrl+E), **Inset** (I), **Bevel** (Ctrl+B), **Loop cut** (Ctrl+R), **Knife** (K), **Merge** (M), **Split** (Y), **Fill** a hole (Alt+F), **Delete** (X or Delete), **Flip** (Shift+N) and **Triangulate** (Ctrl+T). Each happens at once; change its amount in the options bar, and it's done again in its place.
- **Face colour** (options bar) colours the selected faces, and **Same colour** (Shift+G) selects every face of the same colour.
- A library or outline part edited this way becomes a plain mesh: its sizes or outline settings go (undo brings them back).

### Painting on a model

- **Paint** (P), **Erase paint** (Shift+P) and **Fill faces** (Alt+P) in the Model tab paint on the model with the Brush's or the Eraser's brush and options, which show in the options bar. The left button paints colour 1, the right colour 2, and [ and ] change the brush's size. Alt+drag turns the view while you paint.
- Strokes land where you see the model, running over the edges between faces. Faces seen nearly edge-on take less, and nothing reaches what's hidden behind another part: paint a part from a side where you can see it.
- With faces selected (Edit polygons), paint stays on them. **Fill faces** paints the face you click (or every selected face) all over.
- Paint lies over the faces' colours, so **Erase paint** shows them again. Each part has its own texture for its paint: **Texture** (options bar) sets how fine it is, from 256 to 4096 pixels across. It stays with the faces when you edit the part.
- **Flat texture** (U) splits the view: the selected part's texture lies flat on the left (its faces in their colours, with their outlines), and the model is on the right. Paint on either and both show it at once. The wheel zooms the flat texture, and the middle button slides it.

### Other apps

- **Importing:** File → **Import 3D model…** (or drop the file on the picture) adds a glTF (`.glb`, or `.gltf` with its `.bin` and pictures beside it) or OBJ (`.obj` with its `.mtl` and pictures) to the picture as a model. Each object becomes a part (keeping which sits on which), its materials become colours, and its pictures become paint. Other apps cut faces into triangles; flat ones come back as one polygon.
- **Sizes:** 100 pixels are a metre both ways. A model that would come out tiny, or bigger than the picture, is scaled to fit.
- **Exporting:** File → **Export model…** writes the selected (or open) model as `.glb`, or `.obj` with its `.mtl` and pictures beside it, as it rests (without its moves). Other apps show the paint with the faces' colours under it, and a `.glb` opens in Pigmento again exactly as it was.
- **Limits:** a model can have 256 parts and 50,000 triangles, and a picture 200,000 triangles in all. Compressed glTF (Draco or meshopt) can't be read yet.

## Image

The Image tab resizes the picture or the canvas, crops, rotates and flips, and inverts colours. **Resize** (Ctrl+W) keeps the proportions while "Keep aspect ratio" is ticked, and lets you choose how pixels are resampled.

## View

- **Zoom** with Ctrl+mouse wheel, Ctrl+Plus/Minus, the status bar's slider, or **Fit to window** (Ctrl+0). Hold Space and drag to move around.
- **Rulers** (Ctrl+R), **Gridlines** (Ctrl+G) and the **Pixel grid** help with lining things up. Drag guides out of the rulers, and turn on **Snapping** to snap to the grid, guides, the canvas and other layers.
- **Turn view** turns the view, never the picture: drag with the Turn view tool (hold Shift for 15° steps) or use Ctrl+Alt+Left/Right. Ctrl+Alt+0 sets it upright again.
- **Reference image** shows a picture to draw from over the canvas. Move it, resize it from its corner and change its opacity. It is never saved or exported.
- **Themes:** Pigmento, GitHub, VS Code, Claude, Pierre and High contrast, each in Light, Dark or Match Windows, optionally using the Windows accent colour.
- **Full screen** hides the window frame.

## Settings

File → Settings (Ctrl+Alt+S) has three pages:

- **General** sets the interface size (80–200 %) and Simple or Full mode.
- **AI assistants** sets what AI assistants may do and how to connect one (see [AI assistants](#ai-assistants)).
- **Keyboard shortcuts** lists every command. Press **+** on a row, then press the keys you want, or a mouse side button. If the keys are already taken, Pigmento asks whether to move them over; tools can also share a letter, and pressing it again switches between them. Remove a shortcut with its ×, or reset one command or all of them.

## AI assistants

An AI assistant can use Pigmento the way you do, through the Model Context Protocol (MCP). It looks at your picture, then paints, retouches, edits, animates, builds and paints 3D models, and saves, in the window you have open, while you watch. It works with any MCP client, such as Claude Desktop, Claude Code, VS Code and Cursor. Pigmento has no assistant of its own: you connect the one you use.

### Connecting an assistant

1. Open File → Settings (Ctrl+Alt+S) → **AI assistants**. Under **Connect an assistant**, choose yours. Pigmento shows what to add to it, with a **Copy** button.
2. Add it to the assistant:
   - **Claude Desktop:** paste it into the config file from Settings → Developer → Edit config.
   - **Claude Code:** run the command shown in a terminal.
   - **VS Code:** paste it into `.vscode/mcp.json` in a project, or into your user MCP settings.
   - **Cursor:** paste it into `mcp.json` (`%USERPROFILE%\.cursor\mcp.json` for every project).
   - **Another MCP client:** give it the command and arguments shown.
3. Start the assistant again. It runs `Pigmento.exe --mcp` to reach Pigmento. With **Only open Pigmento when an assistant uses it** turned on (the default), Pigmento stays closed when the AI app starts and only opens once it calls a Pigmento tool; turn it off to open Pigmento as soon as the assistant connects.

Some clients connect by a URL instead. For them, turn on **Let assistants connect by a local address too** and copy the address. Only programs on this PC can reach it, with the key in the address, and web pages never can. **New key** makes a new address, and the old one stops working.

### What assistants may do

Each kind of thing has its own setting: **Allowed**, **Ask each time** or **Not allowed**. All are Allowed at first.

- **Look at pictures:** picture info, and images of the picture, a layer, a region or a frame.
- **Draw and edit:** layers, selections, painting, effects, the image, animation and 3D models.
- **Open, save and export files:** anywhere, or, with **Only open, save and export files in one folder**, only there.
- **New, close and switch pictures.**
- **Change Pigmento's settings:** the theme, the view and the rest.

An assistant can never change the AI assistants settings. **Ask each time** asks in Pigmento's own dialog: **Allow** (Enter) or **Don't allow** (Esc). Turn off **Allow AI assistants** to stop them connecting at all.

### Watching what they do

- While an assistant is connected, the title bar shows its name. Click it to see who's connected, stop them, or show their activity.
- **Assistant activity**, in the side panel, lists what assistants have done, newest first, and why anything was refused.
- **Stop AI assistants** (Ctrl+Shift+Q, the badge or the panel) refuses whatever they ask until you let them go on.
- Strokes, lines and paths are drawn at a pace you can follow, shapes grow as if dragged, and text is typed out. Set **Drawing** to **Instantly** to skip that.
- When they work at another animation frame, the timeline goes there.
- Each change is one undo step named "Assistant: …", so Ctrl+Z takes their work back a step at a time.
- Your tool, brush settings and colours stay as you left them, unless an assistant sets the colours on purpose.
- An assistant has to say whether to save or throw away unsaved changes before it replaces or closes a picture. It replaces an existing file only when it says so.

The [tool reference](mcp.md) lists everything assistants can do, for the curious and for anyone writing their own client.

## Keyboard shortcuts

These are the defaults; F1 always shows the current ones.

| Command | Keys |
|---|---|
| New, Open, Save, Save as | Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S |
| Undo, Redo | Ctrl+Z, Ctrl+Y |
| Cut, Copy, Paste | Ctrl+X, Ctrl+C, Ctrl+V |
| Paste as new image | Ctrl+Alt+V |
| Select all, Deselect, Invert selection | Ctrl+A, Ctrl+D, Ctrl+Shift+A |
| Free transform | Ctrl+T |
| Smudge, Blur, Sharpen (each press the next); Dodge and burn, Sponge; Clone stamp | K; H; J |
| Liquify; apply, cancel it | Ctrl+Shift+W; Enter, Esc |
| The picture's right-click menu | Menu key or Shift+F10 (with the picture focused) |
| Resize, Canvas size | Ctrl+W, Ctrl+Shift+R |
| Rotate right / left 90° | Ctrl+Period, Ctrl+Comma |
| Zoom in, Zoom out, Fit | Ctrl+Plus, Ctrl+Minus, Ctrl+0 |
| Brush size | [ and ] (or the mouse side buttons) |
| Swap colours, Reset colours | X, D |
| A custom colour: colour 1, colour 2, remove, move | Enter, Shift+Enter, Delete, Ctrl+arrow keys (with it focused) |
| Settings | Ctrl+Alt+S |
| Stop AI assistants, or let them go on | Ctrl+Shift+Q |
| Animate tool | A |
| Perspective plane tool | M |
| Move the selected piece (fold a hinged one, slide the camera when its row is selected) | Arrow keys (Shift: 10 px, or 15° for a fold) |
| Play or stop the animation | Ctrl+Space |
| Previous, next frame | , and . |
| Previous, next keyframe | Shift+, and Shift+. |
| Move a keyframe (or a trim or speed key) a frame, in the timeline | Alt+Left, Alt+Right on its diamond |
| Make a looping layer's last drawing longer or shorter, in the timeline | Left, Right on the loop's end |
| Model editor: Edit polygons; Points, Edges, Faces | Tab (view focused); Alt+1, Alt+2, Alt+3 |
| Model editor: Move, Turn, Scale | W, E, R |
| Model editor: Front, Side, Top, Perspective view; fit | 1, 3, 7, 5; F |
| Model editor: turn the view 15°; zoom | 4, 6, 8, 2; + and − |
| Model editor: select the next, previous part (or point, edge or face); add it | ], [; }, { |
| Model editor: Paint, Erase paint, Fill faces; Flat texture | P, Shift+P, Alt+P; U |
| Keyboard shortcuts | F1 |
| Move between the ribbon, options bar, picture, side panel and status bar | F6, Shift+F6 |

## Where Pigmento keeps things

Everything Pigmento remembers lives in `%APPDATA%\Pigmento`:

- `settings.json`: your settings.
- `recent.json`: the recent files list.
- `shapes`, `brushes` and `patterns`: My shapes, My brushes and your patterns.
- `autosave`: recovery copies.
- `logs`: a record of any errors (useful if you report a problem).

Deleting the folder resets Pigmento to how it was when first installed.

## If something goes wrong

Pigmento tells you in plain words when something fails, such as a file it can't read or a picture too big for the memory that's free. If the window itself runs into trouble, it offers to save a copy of your picture and reload. Work you hadn't saved is offered back from the recovery copy. Details go to the log in `%APPDATA%\Pigmento\logs`.

## Tips

- Very large pictures (100 megapixels and more) work, but leave other apps room: each layer of a 10000 × 10000 picture needs about 400 MB.
- Ctrl+Alt+Shift+P shows a performance overlay with the frame time, pointer latency and memory.
- If something goes wrong, Pigmento says what happened in plain words. Your work is still in the recovery copy if the app closes.
