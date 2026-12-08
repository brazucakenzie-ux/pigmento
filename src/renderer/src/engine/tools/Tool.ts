import type { AnimationController } from '../anim/AnimationController';
import type { Piece } from '../anim/piece';
import type { BrushSettings } from '../brush/types';

/** A picture to draw from, shown over the canvas; never saved or exported. */
export interface ReferenceInfo {
  /** Size in its own pixels. */
  w: number;
  h: number;
  /** Top-left corner in document coordinates. */
  x: number;
  y: number;
  scale: number;
  opacity: number;
  visible: boolean;
}
import type { RGBA } from '../core/color';
import type { Point, Rect } from '../core/geometry';
import type { PaintDocument, Layer, VectorLayer } from '../doc/Document';
import type { VectorNode } from '../vector/model';
import type { ShapeStyle } from '../live/ShapeObject';
import type { Selection, SelectionMode } from '../doc/Selection';
import type { History } from '../history/History';
import type { LiveObject } from '../live/LiveObject';
import type { Overlay } from '../render/Overlay';
import type { View } from '../render/View';
import type { LayerFilter } from '../render/Renderer';
import type { TileDelta } from '../raster/Surface';
import type { I18nKey } from '../../i18n';
import type { Symmetry } from '../brush/symmetry';

/** Where a tool's button goes in the ribbon. */
export type ToolGroup = 'selection' | 'tools' | 'brushes' | 'shapes' | 'retouch';

interface OptionBase {
  key: string;
  labelKey: I18nKey;
  /** Hide this option unless the predicate on current values holds. */
  visibleIf?: (values: Record<string, unknown>) => boolean;
  /** Shown only in Full mode (Simple mode keeps the Paint essentials). */
  advanced?: boolean;
}

export type SliderUnit = 'px' | '%' | 'pt' | '×' | '°';

export type OptionSpec =
  | (OptionBase & {
      type: 'slider';
      min: number;
      max: number;
      step?: number;
      unit?: SliderUnit | ((values: Record<string, unknown>) => SliderUnit);
      default: number;
      /** Quick-pick values shown as chips (Paint-style size picker). */
      presets?: number[] | ((values: Record<string, unknown>) => number[]);
      /** Logarithmic slider for wide ranges such as brush size. */
      log?: boolean;
      /** Key of a sibling segmented option rendered inline as this slider's unit toggle. */
      unitOption?: string;
      /** Convert the slider's value when its unitOption switches, keeping drawn size stable. */
      convertOnUnit?: (value: number, from: string, to: string, dpi: number) => number;
    })
  | (OptionBase & { type: 'toggle'; default: boolean; icon?: string })
  | (OptionBase & {
      type: 'segmented';
      default: string;
      choices: { value: string; labelKey: I18nKey; icon?: string }[];
      iconsOnly?: boolean;
    })
  | (OptionBase & { type: 'font'; default: string })
  /** Gradient colours: a list of stops, or null for primary → secondary colour. */
  | (OptionBase & { type: 'gradient'; default: GradientStopValue[] | null })
  /** A fill pattern id (built-in or saved). */
  | (OptionBase & { type: 'pattern'; default: string })
  /** A picture (image asset id, '' for none). */
  | (OptionBase & { type: 'image'; default: string })
  /** A button that opens more options in a popover (their values are ordinary options). */
  | (OptionBase & { type: 'popover'; icon: string; options: OptionSpec[]; summary?: (values: Record<string, unknown>) => I18nKey })
  /** A brush from the brush library (its id). */
  | (OptionBase & { type: 'brush'; default: string })
  /** A shape from the shape library (its id). */
  | (OptionBase & { type: 'shape'; default: string })
  /** Slider values per library shape: { shapeId: { param: value } }; `shapeKey` names the shape option. */
  | (OptionBase & { type: 'shapeParams'; shapeKey: string; default: Record<string, Record<string, number>> })
  | (OptionBase & { type: 'hint' });

export type ToolOptions = Record<string, unknown>;

/** How gradient stops are kept in tool options (and settings): colour as #rrggbbaa. */
export interface GradientStopValue {
  pos: number;
  color: string;
}

/** Pattern paint for the Fill tool. */
export interface FillPattern {
  pattern: string;
  /** Pattern colours for built-in patterns (saved patterns keep their own). */
  fg: RGBA;
  bg: RGBA | null;
  /** Whole-number zoom of the tile, 1–8. */
  scale: number;
}

export interface ToolPointerEvent {
  /** Document coordinates (fractional). */
  x: number;
  y: number;
  /** Screen coordinates in CSS px relative to the canvas viewport. */
  sx: number;
  sy: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  pointerType: 'mouse' | 'pen' | 'touch';
  /** 0 = primary (left/pen tip), 2 = secondary (right/barrel). */
  button: 0 | 2;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  /** Pen held with the eraser end. */
  eraser: boolean;
  /** Click count (2 = double-click). */
  detail: number;
  timeStamp: number;
}

/** Engine services available to tools. The Engine implements this interface. */
export interface ToolContext {
  readonly doc: PaintDocument;
  /** Open the model editor on a model piece (false if it isn't one). */
  openModelEditor(id: string): boolean;
  /** Pieces, keyframes and the timeline (the Animate tool). */
  readonly anim: AnimationController;
  readonly view: View;
  readonly history: History;
  readonly primary: RGBA;
  readonly secondary: RGBA;
  readonly live: LiveObject | null;
  readonly transparentSelection: boolean;
  /** Symmetry for brush tools (shared by all of them). */
  readonly symmetry: Symmetry;
  setSymmetry(change: Partial<Symmetry>): void;
  setPrimary(c: RGBA): void;
  setSecondary(c: RGBA): void;
  /** Options of the given tool (defaults merged with saved values). */
  options(toolId: string): ToolOptions;
  /** Composite area changed (live objects). */
  invalidate(r: Rect | null): void;
  invalidateOverlay(): void;
  /** Re-upload the active layer inside r through any display filters. */
  syncActiveLayer(r: Rect | null): void;
  addLayerFilter(f: LayerFilter): void;
  removeLayerFilter(f: LayerFilter): void;
  setLive(obj: LiveObject | null): void;
  /** Rasterise the live object; `keepSelection` keeps a moved floating selection selected. */
  commitLive(keepSelection?: boolean): void;
  cancelLive(): void;
  /** Record a pixel change of `layer` as an undoable step. */
  pushPixels(label: I18nKey, layer: Layer, delta: TileDelta | null, selBefore?: Selection | null, selAfter?: Selection | null): void;
  /** True if the active layer can be painted (visible and unlocked); notifies otherwise. */
  canPaint(): boolean;
  /** A piece's own pixels changed inside r (its pixels; null = all) during a stroke: show it. */
  pieceChanged(piece: Piece, r: Rect | null): void;
  /** Record a change to a piece's own pixels as an undoable step. */
  pushPiecePixels(label: I18nKey, piece: Piece, delta: TileDelta | null): void;
  /** Show a short message (a toast). */
  notify(kind: 'info' | 'error', key: I18nKey): void;
  /** Show a selection without recording it (e.g. while a new one is being drawn). */
  setSelection(sel: Selection | null): void;
  /** Change the selection as an undoable step. */
  changeSelection(sel: Selection | null, label: I18nKey): void;
  /** Combine a new selection with the current one by `mode`, as an undoable step. */
  applySelection(next: Selection | null, mode: SelectionMode, label: I18nKey): void;
  /** Select similar colour around (x, y). */
  magicWand(x: number, y: number, o: { tolerance: number; contiguous: boolean; sampleAll: boolean }, mode: SelectionMode): Promise<void>;
  /** Re-report selection size/position (after moving a floating selection). */
  emitSelectionInfo(): void;
  /** Lift the current selection into a floating object (copy = leave the original). */
  liftSelection(copy: boolean): LiveObject | null;
  setTool(id: string): void;
  restorePreviousTool(): void;
  /** Colour of the composited image (paper included) at a document pixel. */
  sampleColor(x: number, y: number): RGBA;
  /** The composited image (paper included) over an area, straight RGBA (Sample all layers). */
  sampleArea(r: Rect): Uint8ClampedArray;
  /** Snap a document point to the grid, guides, canvas and objects (when snapping is on). */
  snapPoint(p: Point): Point;
  /** Shift that lines a moving box up with the snap targets (shows alignment lines). */
  snapMove(r: Rect): Point;
  /** Shape layers: the active one, and its selected objects (by id). */
  readonly activeVector: VectorLayer | null;
  readonly vectorSelection: readonly string[];
  setVectorSelection(ids: readonly string[]): void;
  selectedVectorNodes(): VectorNode[];
  /** Topmost object under a document point on the active shape layer. */
  vectorHit(p: Point): string | null;
  vectorIdsIn(r: Rect): string[];
  /** Show objects during a drag; record the drag as one step at the end. */
  previewVector(layer: VectorLayer, objects: readonly VectorNode[]): void;
  recordVector(label: I18nKey, layer: VectorLayer, before: readonly VectorNode[]): void;
  /** Edit an object's corners and handles as a live shape. */
  editVectorShape(id: string): boolean;
  restyleVector(change: Partial<ShapeStyle>): void;
  /** Delete the selected objects (or selected pixels). */
  deleteSelection(): void;
  selectedVectorStyle(): ShapeStyle | null;
  /** Fill the area of similar colour with a colour or a pattern. */
  floodFill(x: number, y: number, paint: RGBA | FillPattern, tolerance: number, contiguous: boolean): Promise<void>;
  zoomAt(zoom: number, sx: number, sy: number): void;
  zoomToRect(r: Rect): void;
  /** Turn the view (never the image) to this many degrees. */
  setViewRotation(deg: number): void;
  /** The reference image floating over the canvas (view only), if one is loaded. */
  readonly reference: ReferenceInfo | null;
  updateReference(change: Partial<Pick<ReferenceInfo, 'x' | 'y' | 'scale' | 'opacity' | 'visible'>>): void;
  setCursor(css: string): void;
  /** Report the tool's hint text override (null restores the default hint). */
  setHint(key: I18nKey | null): void;
  /** Text-editing state for the UI's in-place editor. */
  setTextEditing(state: TextEditState | null): void;
}

export interface TextEditState {
  text: string;
  /** Document-space top-left and size of the text box. */
  x: number;
  y: number;
  w: number;
  h: number;
  fontCss: string;
  fontPx: number;
  lineHeightPx: number;
  align: 'left' | 'center' | 'right';
  color: string;
  underline: boolean;
  strike: boolean;
  /** Bumped when the editor should re-focus/re-read (new box). */
  session: number;
}

export interface Tool {
  readonly id: string;
  readonly labelKey: I18nKey;
  readonly hintKey: I18nKey;
  /** Icon id resolved by the UI's icon map. */
  readonly icon: string;
  readonly shortcut?: string;
  readonly group: ToolGroup;
  readonly order: number;
  /** Not shown in the ribbon or menus (a mode entered by a command, like free transform). */
  readonly hidden?: boolean;
  /** Picking it from a selection tool keeps the selection (Liquify works inside it); other tools drop it, as in Paint. */
  readonly keepsSelection?: boolean;
  /** Draws with brush symmetry (the options bar shows its control). */
  readonly symmetry?: boolean;
  /** Picked from the Shapes tab's gallery rather than a button in the Home tab. */
  readonly galleryOnly?: boolean;
  readonly options: OptionSpec[];
  /** Tool records a history step and benefits from the pen's eraser end override. */
  readonly paints?: boolean;
  /** Can paint a piece's own pixels (Paint on piece): the brush-engine tools and Fill. */
  readonly paintsPieces?: boolean;
  /**
   * The brush this tool lays paint with, for stroking outlines and paths (Brush, Pencil,
   * Eraser). Tools that change pixels in place (Smudge, Blur…) have none.
   */
  strokeBrush?(ctx: ToolContext): { settings: BrushSettings; size: number; opacity: number; op: 'over' | 'erase' };
  cursor(ctx: ToolContext, p: Point | null): string;
  activate?(ctx: ToolContext): void;
  deactivate?(ctx: ToolContext): void;
  pointerDown(ctx: ToolContext, e: ToolPointerEvent): void;
  pointerMove(ctx: ToolContext, e: ToolPointerEvent): void;
  pointerUp(ctx: ToolContext, e: ToolPointerEvent): void;
  hover?(ctx: ToolContext, e: ToolPointerEvent): void;
  /**
   * A right-click here opens the picture's right-click menu (Cut, Copy, Crop…) instead of
   * reaching the tool, as Paint's selection tools do.
   */
  contextMenu?(ctx: ToolContext, e: ToolPointerEvent): boolean;
  /** Return true if the key was handled. */
  keyDown?(ctx: ToolContext, e: KeyboardEvent): boolean;
  drawOverlay?(ctx: ToolContext, ov: Overlay, hover: Point | null): void;
  optionsChanged?(ctx: ToolContext): void;
  colorsChanged?(ctx: ToolContext): void;
}

/** Every option with a value, popovers opened up. */
export function flatOptions(specs: readonly OptionSpec[]): Exclude<OptionSpec, { type: 'popover' | 'hint' }>[] {
  const out: Exclude<OptionSpec, { type: 'popover' | 'hint' }>[] = [];
  for (const s of specs) {
    if (s.type === 'popover') out.push(...flatOptions(s.options));
    else if (s.type !== 'hint') out.push(s);
  }
  return out;
}

export function defaultOptions(tool: Tool): ToolOptions {
  const o: ToolOptions = {};
  for (const spec of flatOptions(tool.options)) o[spec.key] = spec.default;
  return o;
}
