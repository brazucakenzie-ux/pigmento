import type { CustomBrushFile } from './brushFormat';
import type { CustomShapeFile } from './shapeFormat';
import type { AssetKind, OpenedAsset, OpenedModel } from './assets';
import type { FileFormat } from './formats';
import type { Settings } from './settings';

/** IPC channel names. Main registers handlers, preload invokes them. */
export const IPC = {
  openDialog: 'files:open-dialog',
  saveDialog: 'files:save-dialog',
  readFile: 'files:read',
  chooseFolder: 'files:choose-folder',
  writeFile: 'files:write',
  grantDropped: 'files:grant-dropped',
  clipboardRead: 'clipboard:read-image',
  clipboardWrite: 'clipboard:write-image',
  clipboardHas: 'clipboard:has-image',
  recentList: 'recent:list',
  recentAdd: 'recent:add',
  recentRemove: 'recent:remove',
  recentClear: 'recent:clear',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  confirmSave: 'window:confirm-save',
  showError: 'window:show-error',
  closeWindow: 'window:close',
  requestClose: 'window:request-close',
  setOverlay: 'window:set-title-bar-overlay',
  toggleFullscreen: 'window:toggle-fullscreen',
  newWindow: 'window:new',
  getLaunchFile: 'window:get-launch-file',
  docState: 'window:doc-state',
  systemTheme: 'system:theme',
  print: 'system:print',
  wallpaper: 'system:wallpaper',
  appInfo: 'app:info',
  logError: 'log:error',
  memory: 'system:memory',
  autosaveRegister: 'autosave:register',
  autosaveWrite: 'autosave:write',
  autosaveClear: 'autosave:clear',
  autosaveList: 'autosave:list',
  autosaveRead: 'autosave:read',
  patternsList: 'patterns:list',
  patternsSave: 'patterns:save',
  patternsRemove: 'patterns:remove',
  assetOpen: 'asset:open',
  modelOpen: 'model:open',
  modelDropped: 'model:dropped',
  modelSaveDialog: 'model:save-dialog',
  modelWrite: 'model:write',
  assetSave: 'asset:save',
  shapesList: 'shapes:list',
  shapesSave: 'shapes:save',
  shapesRemove: 'shapes:remove',
  brushesList: 'brushes:list',
  brushesSave: 'brushes:save',
  brushesRemove: 'brushes:remove',
  // main -> renderer events
  evCloseRequested: 'ev:close-requested',
  evOpenFile: 'ev:open-file',
  evNotice: 'ev:notice',
  evThemeChanged: 'ev:theme-changed',
  evFullscreen: 'ev:fullscreen',
  evRecentChanged: 'ev:recent-changed',
  assistantReply: 'assistant:reply',
  assistantReady: 'assistant:ready',
  assistantsState: 'assistant:state',
  assistantsPause: 'assistant:pause',
  evAssistantCall: 'ev:assistant-call',
  evAssistantsState: 'ev:assistants-state',
} as const;

/** One thing an assistant did (or tried to): what, by whom, when, and how it went. */
export interface AssistantActivity {
  id: number;
  /** When (ms since 1970). */
  time: number;
  client: string;
  /** The tool's title, e.g. Picture info. */
  title: string;
  ok: boolean;
  /** Why it didn't happen. */
  message?: string;
}

/** AI assistants as every window shows them: who's connected, whether they're stopped, what they've done. */
export interface AssistantsState {
  connected: { id: number; name: string }[];
  paused: boolean;
  activity: AssistantActivity[];
}

/** The call a window answers by asking the user whether an assistant may go ahead (its ask says what for). */
export const ASSISTANT_ASK = 'pigmento.ask';

/** A tool call from an AI assistant, for a window to carry out. */
export interface AssistantCall {
  id: number;
  tool: string;
  args: Record<string, unknown>;
  /** The assistant's name, as its client gives it. */
  client: string;
  /** The tool's title, e.g. Picture info. */
  title: string;
  /** Set when the user is to be asked first: what it wants to do, in words (e.g. look at pictures). */
  ask?: string;
  /** Changes play out at a pace you can follow, or are made at once (Settings → AI assistants). */
  pace?: 'watch' | 'instant';
}

/** What an assistant gets back: words, data and pictures (PNG, base64). */
export interface AssistantResult {
  text?: string;
  data?: unknown;
  images?: { mimeType: 'image/png'; base64: string }[];
}

/** A window's answer to a tool call: what it did, or why it couldn't (in plain words). */
export type AssistantReply = { ok: true; result: AssistantResult } | { ok: false; error: string };

export interface OpenedFile {
  path: string;
  name: string;
  bytes: Uint8Array;
}

export interface RecentFile {
  path: string;
  name: string;
  openedAt: number;
}

export interface SystemTheme {
  dark: boolean;
  highContrast: boolean;
  /** Windows accent colour as #rrggbb, or null if unavailable. */
  accent: string | null;
}

export type WallpaperStyle = 'fill' | 'fit' | 'stretch' | 'tile' | 'center';

export interface PrintRequest {
  png: Uint8Array;
  widthPx: number;
  heightPx: number;
  dpi: number;
  title: string;
}

export interface SaveDialogRequest {
  defaultName: string;
  format: FileFormat;
  /** Export: offer only `format` (an image format), titled "Export image". */
  exportOnly?: boolean;
}

export interface SaveDialogResult {
  path: string;
  format: FileFormat;
}

export interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  isE2E: boolean;
  /** The first-run tour may show (always outside tests; in tests only when asked for). */
  firstRunTour: boolean;
  isPackaged: boolean;
  userData: string;
  /** The command line an MCP client runs to reach this Pigmento. */
  mcp: { command: string; args: string[] };
}

export interface AutosaveMeta {
  /** Document name shown in the recovery list. */
  name: string;
  /** File the document was last saved to, if any. */
  path: string | null;
}

export interface AutosaveEntry extends AutosaveMeta {
  id: string;
  savedAt: number;
  thumbnail: Uint8Array | null;
}

/** A fill pattern made from a selection, as stored on disk. */
export interface SavedPattern {
  id: string;
  name: string;
  png: Uint8Array;
}

export type Unsubscribe = () => void;

/** The API exposed on `window.pigmento` by the preload script. */
export interface PigmentoApi {
  files: {
    showOpenDialog(): Promise<string | null>;
    showSaveDialog(req: SaveDialogRequest): Promise<SaveDialogResult | null>;
    read(path: string): Promise<OpenedFile>;
    write(path: string, bytes: Uint8Array): Promise<void>;
    /** Pick and read a non-image file (SVG, shape pack, palette); null if cancelled. */
    openAsset(kind: AssetKind): Promise<OpenedAsset | null>;
    /** Save bytes as a non-image file through a Save dialog; resolves the path, or null. */
    saveAsset(kind: AssetKind, defaultName: string, bytes: Uint8Array): Promise<string | null>;
    /** Pick a folder (for the AI assistants' files limit); null if cancelled. */
    chooseFolder(): Promise<string | null>;
    /** Resolve and grant a file dropped from Explorer; returns null if not openable. */
    pathForDroppedFile(file: File): Promise<string | null>;
    /** Pick and read a 3D model (.glb, .gltf, .obj) with the files beside it it names; null if cancelled. */
    openModel(): Promise<OpenedModel | null>;
    /** Read a 3D model dropped from Explorer with the files beside it it names; null if it isn't one. */
    readDroppedModel(file: File): Promise<OpenedModel | null>;
    /** Choose where to export a model (.glb or .obj); null if cancelled. */
    chooseModelSave(defaultName: string): Promise<{ path: string; format: 'glb' | 'obj' } | null>;
    /** Write an exported model to the path just chosen, with its .mtl and pictures (by name) beside it. */
    writeModel(path: string, main: Uint8Array, side: Record<string, Uint8Array>): Promise<void>;
  };
  clipboard: {
    readImage(): Promise<Uint8Array | null>;
    writeImage(png: Uint8Array): Promise<void>;
    hasImage(): Promise<boolean>;
  };
  recent: {
    list(): Promise<RecentFile[]>;
    add(path: string): Promise<void>;
    remove(path: string): Promise<void>;
    clear(): Promise<void>;
    onChanged(cb: (list: RecentFile[]) => void): Unsubscribe;
  };
  /** AI assistants' tool calls (see main/mcp): carried out by the window, which answers each one. */
  assistant: {
    onCall(cb: (call: AssistantCall) => void): Unsubscribe;
    reply(id: number, reply: AssistantReply): void;
    /** Who's connected, whether they're stopped, and what they've done. */
    state(): Promise<AssistantsState>;
    onState(cb: (state: AssistantsState) => void): Unsubscribe;
    /** Stop every assistant (true) or let them go on. */
    pause(paused: boolean): void;
  };
  settings: {
    get(): Promise<Settings>;
    set(patch: Partial<Settings>): Promise<void>;
  };
  window: {
    confirmSave(docName: string): Promise<'save' | 'discard' | 'cancel'>;
    showError(title: string, message: string): Promise<void>;
    /** Close for real (after the unsaved-changes check passed). */
    close(): Promise<void>;
    /** Ask to close, as if the title-bar X was clicked (runs the unsaved-changes check). */
    requestClose(): Promise<void>;
    setTitleBarOverlay(color: string, symbolColor: string, height: number): Promise<void>;
    /** Scale the whole interface (0.8–1.5). */
    setUiScale(scale: number): void;
    toggleFullscreen(): Promise<boolean>;
    newWindow(): Promise<void>;
    getLaunchFile(): Promise<string | null>;
    /** Tells main whether this window holds work, so "Open with" can reuse blank windows. */
    setDocState(state: { dirty: boolean; hasFile: boolean }): void;
    onCloseRequested(cb: () => void): Unsubscribe;
    onOpenFile(cb: (path: string) => void): Unsubscribe;
    onFullscreenChanged(cb: (full: boolean) => void): Unsubscribe;
  };
  autosave: {
    /** Claim a session id for this window (its autosave is never offered for recovery). */
    register(sessionId: string): Promise<void>;
    write(sessionId: string, project: Uint8Array, thumbnail: Uint8Array | null, meta: AutosaveMeta): Promise<void>;
    /** Remove this session's autosave (after a save or a clean close). */
    clear(sessionId: string): Promise<void>;
    /** Autosaves left by sessions that didn't close cleanly (offered once per app run). */
    list(): Promise<AutosaveEntry[]>;
    read(sessionId: string): Promise<Uint8Array>;
  };
  patterns: {
    list(): Promise<SavedPattern[]>;
    /** Store a PNG under a name; resolves the new id. */
    save(png: Uint8Array, name: string): Promise<string>;
    remove(id: string): Promise<void>;
  };
  /** Personal shapes made with the Shape Editor. */
  shapes: {
    list(): Promise<CustomShapeFile[]>;
    /** Add or replace one (by id). */
    save(shape: CustomShapeFile): Promise<void>;
    remove(id: string): Promise<void>;
  };
  /** Personal brushes made with the Brush Designer. */
  brushes: {
    list(): Promise<CustomBrushFile[]>;
    /** Add or replace one (by id). */
    save(brush: CustomBrushFile): Promise<void>;
    remove(id: string): Promise<void>;
  };
  system: {
    getTheme(): Promise<SystemTheme>;
    onThemeChanged(cb: (t: SystemTheme) => void): Unsubscribe;
    print(req: PrintRequest): Promise<boolean>;
    setWallpaper(png: Uint8Array, style: WallpaperStyle): Promise<void>;
    appInfo(): Promise<AppInfo>;
    /** Memory the system has (bytes): free now, and in all. */
    memory(): Promise<{ free: number; total: number }>;
    /** Record an error in the app's log. */
    logError(where: string, message: string): void;
    /** A notice from the main process (e.g. it hit an error). */
    onNotice(cb: (n: { kind: 'error' | 'info'; key: string }) => void): Unsubscribe;
  };
}
