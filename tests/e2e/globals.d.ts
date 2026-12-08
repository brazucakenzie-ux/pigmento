import type { PigmentoApi } from '../../src/shared/ipc';

/** Shape of the test hook exposed by the renderer when PIGMENTO_E2E=1. */
export interface PigmentoTestHook {
  pixel(x: number, y: number): { r: number; g: number; b: number; a: number };
  doc(): { width: number; height: number };
  history(): { index: number; length: number; dirty: boolean };
  brushSheet(cellW: number, cellH: number, cols: number): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  /** Every retouch tool's stroke across the same picture at three sizes (replaces the picture). */
  retouchSheet(cellW: number, cellH: number): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  motionSheet(): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  tool(): string;
  /** Pick a tool and set some of its options (the rest stay as they are). */
  useTool(id: string, options?: Record<string, unknown>): void;
  toolOptions(id: string): Record<string, unknown>;
  /** One layer's own pixel (not the picture's); null if it isn't a pixels layer. */
  layerPixel(id: string, x: number, y: number): { r: number; g: number; b: number; a: number } | null;
  docToScreen(x: number, y: number): { x: number; y: number };
  liveKind(): string | null;
  selection(): { x: number; y: number; w: number; h: number } | null;
  selectionAt(x: number, y: number): number;
  selectionArea(): number;
  savedSelections(): { id: string; name: string; w: number; h: number }[];
  transformInfo(): { x: number; y: number; w: number; h: number; angle: number; skew: number; distorted: boolean } | null;
  transformCorners(): { x: number; y: number }[] | null;
  guides(): { axis: 'x' | 'y'; pos: number }[];
  vectorObjects(id?: string): VectorObject[] | null;
  vectorSelection(): string[];
  shapeSheet(cell: number, cols: number): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  compareSheets(a: number[], b: number[], cell: number, cols: number, cellH?: number): Promise<number[]>;
  pathInfo(): { drawing: boolean; closed: boolean; selected: { smooth: boolean } | null; anchors: number } | null;
  setVectorSelection(ids: string[]): void;
  activeLayerKind(): 'raster' | 'group' | 'vector';
  addGuide(axis: 'x' | 'y', pos: number): void;
  snapLines(): { axis: 'x' | 'y'; pos: number; kind: string; from: number; to: number }[];
  openPath(path: string): Promise<boolean>;
  filePath(): string | null;
  autosaveNow(): Promise<boolean>;
  layers(): { tree: LayerNode[]; activeId: string; count: number };
  screenPixel(x: number, y: number): Promise<{ r: number; g: number; b: number; a: number }>;
  screenPixels(points: { x: number; y: number }[]): Promise<{ r: number; g: number; b: number; a: number }[]>;
  displayPixel(x: number, y: number): Promise<{ r: number; g: number; b: number; a: number }>;
  viewRotation(): number;
  breakInterface(): void;
  fillLayer(id: string, c: { r: number; g: number; b: number; a: number }, r?: { x: number; y: number; w: number; h: number }): void;
  selectRect(x: number, y: number, w: number, h: number): void;
  anim(): {
    fps: number;
    length: number;
    loop: 'loop' | 'once' | 'pingpong';
    frame: number;
    selectedId: string | null;
    pieces: { id: string; name: string; layerId: string; keys: { frame: number; easing: string }[]; kind: 'piece' | 'group'; parent: string | null; hinged: boolean; loop: 'off' | 'loop' | 'pingpong'; spinKeys: { frame: number; easing: string }[]; drawings: number[] | null; drawingLoop: { mode: 'cycle' | 'pingpong'; end: number } | null; model: boolean; parts: { id: string; name: string; keys: { frame: number; easing: string }[]; spins: boolean }[] }[];
    current: { x: number; y: number; w: number; h: number; angle: number; skew: number; opacity: number; easing: string; keyed: boolean; curved: boolean; fold: number; group: boolean; link: 'none' | 'follows' | 'hinged'; follow: { layerId: string; objectId: string; sub: number } | null; progress: number; face: boolean; faceAngle: number; trails: { id: string; kind: string; brush: string; size: number; emitter: { x: number; y: number }; colors: { pos: number }[]; keys: { frame: number; amount: number }[]; emission: number; keyed: boolean }[]; loop: string; spin: { spin: number; tilt: number; turn: number; keyed: boolean; easing: string; keys: number[]; at: number } | null } | null;
    playing: boolean;
    cels: Record<string, number[]>;
    celLoops: Record<string, { mode: 'cycle' | 'pingpong'; end: number }>;
    paintOnPiece: boolean;
    camera: { x: number; y: number; strength: number };
    light: { angle: number; height: number };
    cameraSelected: boolean;
    cameraKeys: { frame: number; easing: string }[];
  };
  animateSelection(keepOriginal?: boolean): boolean;
  addModel(shape: string, params?: Record<string, number>, outline?: boolean): string | null;
  exportFrameCanvas(frame: number): OffscreenCanvas;
  modelEditor(): { pieceId: string; name: string; view: 'front' | 'side' | 'top' | 'perspective' | null; parts: { id: string; name: string; parent: string | null }[]; selected: string[]; part: { id: string; name: string; place: { position: number[]; rotation: number[]; scale: number[] }; shape: { id: string; params: Record<string, number> } | null; pivot: number[]; keys: number[]; keyed: boolean; spin: { spin: number; tilt: number; turn: number }; mirror: boolean } | null; tool: 'move' | 'turn' | 'scale'; snap: boolean; grid: number; draft: { kind: 'extrude' | 'spin'; points: number; source: string | null; ready: boolean } | null; paint: 'brush' | 'eraser' | 'fill' | null; flat: boolean; textureSize: number | null; camera: { yaw: number; pitch: number; scale: number; target: [number, number, number]; ortho: boolean } } | null;
  editorMesh(): { points: number; faces: number; open: number } | null;
  modelPaint(id: string): { size: number | null; painted: number }[] | null;
  addHeavyModel(triangles: number): string | null;
  editorDrawTimes(n: number): number[];
  modelParts(id: string): { name: string; parent: string | null; faces: number; sides: Record<number, number>; color: { r: number; g: number; b: number; a: number }; texture: number | null; painted: number; mirror: boolean }[] | null;
  editorFlatPoint(u: number, v: number): { x: number; y: number } | null;
  editorUvAt(x: number, y: number, z: number): [number, number] | null;
  editorGizmo(): { centre: { x: number; y: number }; tips: { x: number; y: number }[] } | null;
  editorPoint(x: number, y: number, z: number): { x: number; y: number; z: number } | null;
  editorPixel(x: number, y: number): Promise<{ r: number; g: number; b: number; a: number }>;
  modelInfo(id: string): { shape: string | null; params: Record<string, number> | null; color: { r: number; g: number; b: number; a: number }; look: { outline: boolean; outlineColor: { r: number; g: number; b: number; a: number }; outlineWidth: number }; sheet: { x: number; y: number; w: number; h: number }; origin: { x: number; y: number } } | null;
  celMirrors(): number;
  setTimeline(change: { fps?: number; length?: number }): boolean;
  renderTimes(frames: number[]): number[];
  encodeAnimation(format: 'gif' | 'mp4', count: number): Promise<{ ms: number; bytes: number }>;
  pieceKeys(id: string): { frame: number; x: number; y: number; in: { x: number; y: number } | null; out: { x: number; y: number } | null; easing: string; progress: number }[];
  pieceAt(id: string, frame: number): { x: number; y: number; sx: number; sy: number; angle: number; skew: number; opacity: number; scrollX: number; scrollY: number; depth: number; tilt: number; turn: number; fold: number } | null;
  setFrame(frame: number): void;
  setPieceKey(id: string, frame: number, change: Partial<Record<'x' | 'y' | 'sx' | 'sy' | 'angle' | 'skew' | 'opacity' | 'scrollX' | 'scrollY' | 'depth' | 'tilt' | 'turn', number>>): boolean;
  pieceInfo(id: string): { w: number; h: number; home: { x: number; y: number; w: number; h: number }; layerId: string } | null;
  piecePixel(id: string, x: number, y: number): { r: number; g: number; b: number; a: number } | null;
  pieceFromLayer(keepOriginal?: boolean): boolean;
  setPieceRepeat(id: string, repeat: 'none' | 'x' | 'y' | 'both'): boolean;
  selectPiece(id: string | null): void;
  setPieceBack(id: string, back: 'mirror' | 'hide'): boolean;
  gpuPlanes(): boolean;
  exportFramePixel(frame: number, x: number, y: number): { r: number; g: number; b: number; a: number };
  pieceHandle(id: string, x: number, y: number): { x: number; y: number };
  cubeSheet(): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  trimSheet(): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  trailSheet(): Promise<{ ids: string[]; w: number; h: number; png: number[] }>;
  selectCamera(): void;
  perfBoxScene(background?: boolean): { group: string; background: string | null; width: number };
  perfLoopsScene(parts?: string): { trails: number; spinning: number };
  livePuffs(frame: number): number[];
  dragTimes(id: string, steps: number): number[];
  stillExportMs(): number;
  perfStart(): void;
  perfLatency(): { median: number | null; p95: number | null };
  pieceFront(id: string): boolean;
  addTestBox(cx: number, cy: number, size: { w: number; h: number; d: number }, tilt: number, turn: number, hideBacks?: boolean, marks?: boolean, named?: boolean): Record<'front' | 'back' | 'top' | 'bottom' | 'left' | 'right' | 'group', string> | null;
  addLayer(): string;
  setActiveLayer(id: string): void;
  groupLayers(ids: string[]): string | null;
  setLayerProps(id: string, p: Record<string, unknown>): void;
}

export interface VectorObject {
  type: 'shape' | 'group';
  id: string;
  shape?: string;
  box?: { cx: number; cy: number; w: number; h: number; angle: number } | null;
  points?: { x: number; y: number }[];
  mode?: string;
  width?: number;
  outline?: { r: number; g: number; b: number; a: number };
  fill?: { r: number; g: number; b: number; a: number };
  shapeId?: string | null;
  params?: Record<string, number> | null;
  /** The full style (fill and outline styles included). */
  style?: { dash?: string; fillKind?: string; [key: string]: unknown };
  subpaths?: { closed: boolean; anchors: { x: number; y: number; smooth: boolean; in: unknown; out: unknown }[] }[] | null;
  children?: VectorObject[];
}

export interface LayerNode {
  id: string;
  kind: 'raster' | 'group' | 'vector';
  name: string;
  opacity: number;
  blend: string;
  visible: boolean;
  locked: boolean;
  collapsed: boolean;
  depth: number;
  children: LayerNode[];
}

declare global {
  interface Window {
    pigmento: PigmentoApi;
    __pigmentoTest?: PigmentoTestHook;
  }
}
